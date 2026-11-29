import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import {
  ITEM_TRANSITION_SWEEP_INTERVAL_MS,
  itemTransitionSweepTick,
  runItemTransitionSweep,
  startItemTransitionSweep,
} from './item-transition-sweep.server.ts';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPES,
  type NotificationIntent,
} from './notification-catalog.ts';
import { renderNotificationChannel } from './notification-events.server.tsx';
import type * as PolicyModule from './notification-policy.server.ts';
import {
  ITEM_TRANSITION_GRACE_MS,
  markItemNotWanted,
  markItemReceived,
  restoreItem,
} from './wishlist-item-lifecycle.server.ts';

const tracing = vi.hoisted(() => ({ suppressed: false }));
const instance = vi.hoisted(() => ({
  currentIsPrimary: true,
  calledWhileSuppressed: [] as Array<boolean>,
}));
const queueNotification = vi.hoisted(() => vi.fn());
const queueLogEvent = vi.hoisted(() => vi.fn());
const resolvePolicies = vi.hoisted(() => vi.fn());
const captureException = vi.hoisted(() => vi.fn());

vi.mock('@sentry/react-router', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  captureException,
  suppressTracing: async (callback: () => Promise<unknown>) => {
    tracing.suppressed = true;
    try {
      return await callback();
    } finally {
      tracing.suppressed = false;
    }
  },
}));
vi.mock('./litefs.server.ts', () => ({
  getInstanceInfo: async () => {
    instance.calledWhileSuppressed.push(tracing.suppressed);
    return { currentIsPrimary: instance.currentIsPrimary };
  },
}));
vi.mock('./notification-dispatcher.server.ts', () => ({ queueNotification }));
vi.mock('./analytics.server.ts', () => ({ queueLogEvent }));
vi.mock('./notification-policy.server.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof PolicyModule>();
  return {
    ...actual,
    resolveNotificationPoliciesForUsers: (
      ...args: Parameters<typeof actual.resolveNotificationPoliciesForUsers>
    ) => {
      resolvePolicies(...args);
      return actual.resolveNotificationPoliciesForUsers(...args);
    },
  };
});

const afterGrace = () => new Date(Date.now() + ITEM_TRANSITION_GRACE_MS + 1000);

beforeEach(() => {
  instance.currentIsPrimary = true;
  instance.calledWhileSuppressed = [];
});

async function fixture() {
  const [owner, friend, other] = await Promise.all([
    prisma.user.create({ data: createUser() }),
    prisma.user.create({ data: createUser() }),
    prisma.user.create({ data: createUser() }),
  ]);
  const item = await prisma.wishlistItem.create({
    data: {
      ownerId: owner.id,
      title: 'Casserole pot',
      type: 'item',
      sortOrder: 0,
    },
  });
  return { owner, friend, other, item };
}

const soloClaim = (wishlistItemId: string, claimedByUserId: string) =>
  prisma.wishlistClaim.create({ data: { wishlistItemId, claimedByUserId } });

async function pool(
  organizerId: string,
  recipientUserId: string,
  contributorIds: Array<string>,
) {
  return prisma.pool.create({
    data: {
      title: `Pool ${Math.random().toString(36).slice(2, 7)}`,
      organizerId,
      recipientUserId,
      contributors: { create: contributorIds.map((userId) => ({ userId })) },
    },
  });
}

async function idea(poolId: string, proposedById: string, itemId?: string) {
  return prisma.giftIdea.create({
    data: {
      poolId,
      proposedById,
      name: 'An idea',
      wishlistItemId: itemId,
    },
  });
}

async function choose(poolId: string, ideaId: string) {
  await prisma.pool.update({
    where: { id: poolId },
    data: { status: 'DECIDED', chosenIdeaId: ideaId, decidedAt: new Date() },
  });
}

const queued = () =>
  queueNotification.mock.calls.map(([intent]) => intent as NotificationIntent);

describe('itemTransitionSweepTick', () => {
  it('does no writes and stays untraced when nothing is due', async () => {
    const { owner, item } = await fixture();
    await markItemReceived(owner.id, item.id);
    const transaction = vi.spyOn(prisma, '$transaction');

    await itemTransitionSweepTick();

    expect(instance.calledWhileSuppressed).toEqual([true]);
    expect(transaction).not.toHaveBeenCalled();
    expect(queueNotification).not.toHaveBeenCalled();
    expect(queueLogEvent).not.toHaveBeenCalled();
  });

  it('leaves due transitions alone on a replica', async () => {
    const { owner, item } = await fixture();
    const received = await markItemReceived(owner.id, item.id);
    await prisma.wishlistItemTransition.update({
      where: { id: received.ok ? received.transitionId! : '' },
      data: { createdAt: new Date(Date.now() - 2 * ITEM_TRANSITION_GRACE_MS) },
    });
    instance.currentIsPrimary = false;

    await itemTransitionSweepTick();

    expect(
      await prisma.wishlistItemTransition.count({
        where: { finalizedAt: null },
      }),
    ).toBe(1);
  });
});

describe('startItemTransitionSweep', () => {
  it('runs one interval per process even when started again', async () => {
    vi.useFakeTimers();
    try {
      startItemTransitionSweep();
      startItemTransitionSweep();
      await vi.advanceTimersByTimeAsync(ITEM_TRANSITION_SWEEP_INTERVAL_MS);
      expect(instance.calledWhileSuppressed).toEqual([true]);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});

describe('runItemTransitionSweep', () => {
  it('keeps going past a transition whose announcement fails', async () => {
    const { owner, friend, other, item } = await fixture();
    const weighing = await pool(other.id, owner.id, [other.id]);
    await idea(weighing.id, other.id, item.id);
    await markItemNotWanted(owner.id, item.id);
    const second = await prisma.wishlistItem.create({
      data: { ownerId: owner.id, title: 'Kettle', type: 'item', sortOrder: 1 },
    });
    await soloClaim(second.id, friend.id);
    await markItemReceived(owner.id, second.id);
    resolvePolicies.mockImplementationOnce(() => {
      throw new Error('policy read failed');
    });

    expect(await runItemTransitionSweep(afterGrace())).toEqual({
      finalized: 2,
    });

    expect(captureException).toHaveBeenCalledTimes(1);
    expect(queued()).toEqual([
      expect.objectContaining({
        userId: friend.id,
        type: NOTIFICATION_TYPES.CLAIMED_ITEM_RECEIVED,
      }),
    ]);
  });

  it('tells the friend whose claim closed, once, and never the owner', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    await markItemReceived(owner.id, item.id);

    expect(await runItemTransitionSweep(afterGrace())).toEqual({
      finalized: 1,
    });
    expect(await runItemTransitionSweep(afterGrace())).toEqual({
      finalized: 0,
    });

    expect(queued()).toEqual([
      expect.objectContaining({
        userId: friend.id,
        type: NOTIFICATION_TYPES.CLAIMED_ITEM_RECEIVED,
      }),
    ]);
    const inApp = await renderNotificationChannel(
      queued()[0]!,
      NOTIFICATION_CHANNELS.IN_APP,
    );
    expect(inApp.targetUrl).toBe(`/users/${owner.username}/wishlist`);
    expect(queueLogEvent).toHaveBeenCalledTimes(1);
    expect(queueLogEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'wishlist_item_received',
        userId: owner.id,
        properties: expect.objectContaining({
          claimEnded: true,
          poolsNotified: 0,
        }),
      }),
    );
  });

  it('sends nothing for an action undone inside the window', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    await markItemNotWanted(owner.id, item.id);
    await restoreItem(owner.id, item.id);

    expect(await runItemTransitionSweep(afterGrace())).toEqual({
      finalized: 0,
    });
    expect(queueNotification).not.toHaveBeenCalled();
    expect(queueLogEvent).not.toHaveBeenCalled();
  });

  it('tells contributors of every pool planning a removed item, per pool, in that pool’s context', async () => {
    const { owner, friend, other, item } = await fixture();
    const weighing = await pool(friend.id, owner.id, [friend.id, owner.id]);
    await idea(weighing.id, friend.id, item.id);
    const chose = await pool(other.id, owner.id, [other.id, friend.id]);
    await choose(chose.id, (await idea(chose.id, other.id, item.id)).id);
    const choseElse = await pool(other.id, owner.id, [other.id]);
    await idea(choseElse.id, other.id, item.id);
    await choose(choseElse.id, (await idea(choseElse.id, other.id)).id);
    await markItemNotWanted(owner.id, item.id);

    await runItemTransitionSweep(afterGrace());

    const sent = queued().map((intent) => ({
      userId: intent.userId,
      type: intent.type,
      context: intent.context,
      stage: 'stage' in intent.payload ? intent.payload.stage : null,
    }));
    expect(sent).toHaveLength(3);
    expect(sent).toEqual(
      expect.arrayContaining([
        {
          userId: friend.id,
          type: NOTIFICATION_TYPES.POOL_ITEM_REMOVED,
          context: { kind: 'POOL', poolId: weighing.id },
          stage: 'IDEA',
        },
        {
          userId: other.id,
          type: NOTIFICATION_TYPES.POOL_ITEM_REMOVED,
          context: { kind: 'POOL', poolId: chose.id },
          stage: 'CHOSEN',
        },
        {
          userId: friend.id,
          type: NOTIFICATION_TYPES.POOL_ITEM_REMOVED,
          context: { kind: 'POOL', poolId: chose.id },
          stage: 'CHOSEN',
        },
      ]),
    );
    expect(resolvePolicies).toHaveBeenCalledTimes(2);
    for (const [intent, options] of queueNotification.mock.calls) {
      expect(options).toMatchObject({
        policy: { userId: (intent as NotificationIntent).userId },
      });
    }
  });

  it('asks the organizer of the pool that chose a received item, and only them, whether it was theirs', async () => {
    const { owner, friend, other, item } = await fixture();
    const chose = await pool(other.id, owner.id, [other.id, friend.id]);
    await choose(chose.id, (await idea(chose.id, other.id, item.id)).id);
    await markItemReceived(owner.id, item.id);

    await runItemTransitionSweep(afterGrace());

    const asked = Object.fromEntries(
      queued().map((intent) => [
        intent.userId,
        intent.type === NOTIFICATION_TYPES.POOL_ITEM_RECEIVED &&
          intent.payload.askManager,
      ]),
    );
    expect(asked).toEqual({ [other.id]: true, [friend.id]: false });
  });

  it('tells the claimant and every pool still weighing a put-back item', async () => {
    const { owner, friend, other, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const weighing = await pool(other.id, owner.id, [other.id]);
    await idea(weighing.id, other.id, item.id);
    const cancelled = await pool(other.id, owner.id, [other.id]);
    await idea(cancelled.id, other.id, item.id);
    await markItemReceived(owner.id, item.id);
    await runItemTransitionSweep(afterGrace());
    queueNotification.mockClear();
    await prisma.pool.update({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED' },
    });
    await restoreItem(owner.id, item.id);

    await runItemTransitionSweep(new Date(afterGrace().getTime() + 1000));

    expect(queued()).toEqual([
      expect.objectContaining({
        userId: friend.id,
        type: NOTIFICATION_TYPES.CLAIMED_ITEM_RESTORED,
      }),
      expect.objectContaining({
        userId: other.id,
        type: NOTIFICATION_TYPES.POOL_ITEM_RESTORED,
        context: { kind: 'POOL', poolId: weighing.id },
      }),
    ]);
  });

  it('clears the friend’s conflict notice for the claim that just closed', async () => {
    const { owner, friend, item } = await fixture();
    const claim = await soloClaim(item.id, friend.id);
    await prisma.notification.create({
      data: {
        userId: friend.id,
        type: NOTIFICATION_TYPES.WISHLIST_CLAIM_CONFLICT,
        messageKey: 'notifications.wishlistClaimConflict.message',
        metadata: JSON.stringify({ claimId: claim.id }),
      },
    });
    await markItemNotWanted(owner.id, item.id);

    await runItemTransitionSweep(afterGrace());

    expect(
      await prisma.notification.count({ where: { userId: friend.id } }),
    ).toBe(0);
  });

  it('notifies nobody about an item nothing referred to', async () => {
    const { owner, item } = await fixture();
    await markItemNotWanted(owner.id, item.id);

    await runItemTransitionSweep(afterGrace());

    expect(queueNotification).not.toHaveBeenCalled();
    expect(queueLogEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'wishlist_item_not_wanted',
        properties: expect.objectContaining({ hardDeleted: true }),
      }),
    );
  });
});
