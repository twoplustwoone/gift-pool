import { describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import { answerGiverQuestion } from './gift-giver-answers.server.ts';
import {
  NOTIFICATION_TYPES,
  type NotificationIntent,
} from './notification-catalog.ts';
import { dispatchNotification } from './notification-dispatcher.server.ts';
import { chooseIdea } from './pool.server.ts';
import {
  ITEM_TRANSITION_GRACE_MS,
  finalizeItemTransition,
  markItemReceived,
} from './wishlist-item-lifecycle.server.ts';

const queueLogEvent = vi.hoisted(() => vi.fn());
vi.mock('./analytics.server.ts', () => ({ queueLogEvent }));

const afterGrace = () => new Date(Date.now() + ITEM_TRANSITION_GRACE_MS + 1000);

async function receivedItem() {
  const [owner, friend, organizer] = await Promise.all([
    prisma.user.create({ data: createUser() }),
    prisma.user.create({ data: createUser() }),
    prisma.user.create({ data: createUser() }),
  ]);
  const item = await prisma.wishlistItem.create({
    data: { ownerId: owner.id, title: 'Pot', type: 'item', sortOrder: 0 },
  });
  return { owner, friend, organizer, item };
}

const copy = { itemTitle: 'Pot', recipientName: 'Maya' };

async function bellNotification(intent: NotificationIntent) {
  await dispatchNotification(intent);
  return prisma.notification.findFirstOrThrow({
    where: { userId: intent.userId, type: intent.type },
  });
}

async function soloQuestion() {
  const ctx = await receivedItem();
  await prisma.wishlistClaim.create({
    data: { wishlistItemId: ctx.item.id, claimedByUserId: ctx.friend.id },
  });
  const received = await markItemReceived(ctx.owner.id, ctx.item.id);
  const done = await finalizeItemTransition(
    received.ok ? received.transitionId! : '',
    afterGrace(),
  );
  const recordId = done!.endedClaim!.recordId;
  const notification = await bellNotification({
    userId: ctx.friend.id,
    type: NOTIFICATION_TYPES.CLAIMED_ITEM_RECEIVED,
    payload: {
      ...copy,
      transitionId: done!.transitionId,
      wishlistItemId: ctx.item.id,
      recipientUsername: ctx.owner.username,
      recordId,
    },
  });
  return { ...ctx, recordId, notification };
}

async function poolQuestion() {
  const ctx = await receivedItem();
  const pool = await prisma.pool.create({
    data: {
      title: 'Maya turns 30',
      organizerId: ctx.organizer.id,
      recipientUserId: ctx.owner.id,
      contributors: { create: [{ userId: ctx.organizer.id }] },
    },
  });
  const idea = await prisma.giftIdea.create({
    data: {
      poolId: pool.id,
      proposedById: ctx.organizer.id,
      name: 'Pot',
      wishlistItemId: ctx.item.id,
    },
  });
  await prisma.pool.update({
    where: { id: pool.id },
    data: { status: 'DECIDED', chosenIdeaId: idea.id, decidedAt: new Date() },
  });
  const notification = await bellNotification({
    userId: ctx.organizer.id,
    type: NOTIFICATION_TYPES.POOL_ITEM_RECEIVED,
    context: { kind: 'POOL', poolId: pool.id },
    payload: {
      ...copy,
      transitionId: 'transition-1',
      wishlistItemId: ctx.item.id,
      poolId: pool.id,
      poolTitle: pool.title,
      stage: 'CHOSEN',
      askManager: true,
    },
  });
  return { ...ctx, pool, notification };
}

const record = (id: string) =>
  prisma.wishlistClaimRecord.findUniqueOrThrow({ where: { id } });

describe('answerGiverQuestion', () => {
  it('records the friend’s "Not me" on the claim the notice was about, then clears the notice', async () => {
    const { friend, recordId, notification } = await soloQuestion();

    await expect(
      answerGiverQuestion(friend.id, notification.id, 'NO'),
    ).resolves.toEqual({ ok: true, unreadCount: 0 });

    expect(await record(recordId)).toMatchObject({ giverConfirmed: 'NO' });
    expect(
      await prisma.notification.count({ where: { id: notification.id } }),
    ).toBe(0);
    expect(queueLogEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'claim_giver_confirmed',
        userId: friend.id,
        properties: expect.objectContaining({ answer: 'NO', scope: 'SOLO' }),
      }),
    );
  });

  it('will not answer someone else’s question', async () => {
    const { owner, recordId, notification } = await soloQuestion();

    await expect(
      answerGiverQuestion(owner.id, notification.id, 'YES'),
    ).resolves.toMatchObject({ ok: false, reason: 'not-found' });

    expect(await record(recordId)).toMatchObject({ giverConfirmed: null });
    expect(
      await prisma.notification.count({ where: { id: notification.id } }),
    ).toBe(1);
    expect(queueLogEvent).not.toHaveBeenCalled();
  });

  it('records the organizer’s answer on the pool', async () => {
    const { organizer, pool, notification } = await poolQuestion();

    await expect(
      answerGiverQuestion(organizer.id, notification.id, 'YES'),
    ).resolves.toMatchObject({ ok: true });

    expect(
      await prisma.pool.findUniqueOrThrow({ where: { id: pool.id } }),
    ).toMatchObject({ receiptConfirmed: 'YES' });
  });

  it('forgets the answer when the pool chooses a different gift', async () => {
    const { organizer, pool, notification } = await poolQuestion();
    await answerGiverQuestion(organizer.id, notification.id, 'YES');
    const other = await prisma.giftIdea.create({
      data: { poolId: pool.id, proposedById: organizer.id, name: 'Kettle' },
    });

    queueLogEvent.mockReturnValue({ eventId: 'event-1' });
    await chooseIdea(pool.id, other.id, organizer.id);

    expect(
      await prisma.pool.findUniqueOrThrow({ where: { id: pool.id } }),
    ).toMatchObject({
      chosenIdeaId: other.id,
      receiptConfirmed: null,
      receiptConfirmedAt: null,
    });
  });

  it('ignores a contributor who is not the organizer', async () => {
    const { friend, item, pool } = await poolQuestion();
    await prisma.poolContributor.create({
      data: { poolId: pool.id, userId: friend.id },
    });
    const notification = await bellNotification({
      userId: friend.id,
      type: NOTIFICATION_TYPES.POOL_ITEM_RECEIVED,
      context: { kind: 'POOL', poolId: pool.id },
      payload: {
        ...copy,
        transitionId: 'transition-1',
        wishlistItemId: item.id,
        poolId: pool.id,
        poolTitle: pool.title,
        stage: 'CHOSEN',
        askManager: false,
      },
    });
    expect(notification.actions).toBeNull();

    await expect(
      answerGiverQuestion(friend.id, notification.id, 'YES'),
    ).resolves.toMatchObject({ ok: false, reason: 'stale' });
    expect(
      await prisma.pool.findUniqueOrThrow({ where: { id: pool.id } }),
    ).toMatchObject({ receiptConfirmed: null });
  });

  it('drops the question without writing once the pool has chosen another gift', async () => {
    const { organizer, pool, notification } = await poolQuestion();
    const other = await prisma.giftIdea.create({
      data: { poolId: pool.id, proposedById: organizer.id, name: 'Kettle' },
    });
    await prisma.pool.update({
      where: { id: pool.id },
      data: { chosenIdeaId: other.id },
    });

    await expect(
      answerGiverQuestion(organizer.id, notification.id, 'YES'),
    ).resolves.toMatchObject({ ok: false, reason: 'stale' });

    expect(
      await prisma.pool.findUniqueOrThrow({ where: { id: pool.id } }),
    ).toMatchObject({ receiptConfirmed: null });
    expect(
      await prisma.notification.count({ where: { id: notification.id } }),
    ).toBe(0);
  });

  it('treats a notice that asked nothing as not found', async () => {
    const { owner, friend, item } = await receivedItem();
    const notification = await bellNotification({
      userId: friend.id,
      type: NOTIFICATION_TYPES.CLAIMED_ITEM_REMOVED,
      payload: {
        ...copy,
        transitionId: 'transition-1',
        wishlistItemId: item.id,
        recipientUsername: owner.username,
        recordId: 'record-1',
      },
    });

    await expect(
      answerGiverQuestion(friend.id, notification.id, 'YES'),
    ).resolves.toMatchObject({ ok: false, reason: 'not-found' });
    expect(
      await prisma.notification.count({ where: { id: notification.id } }),
    ).toBe(1);
  });
});
