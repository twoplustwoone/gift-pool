import { describe, expect, it } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import { releaseUserClaim } from './wishlist-claims.server.ts';
import {
  ITEM_TRANSITION_GRACE_MS,
  finalizeItemTransition,
  loadOwnerRemovals,
  markItemNotWanted,
  markItemReceived,
  restoreItem,
} from './wishlist-item-lifecycle.server.ts';

const afterGrace = () => new Date(Date.now() + ITEM_TRANSITION_GRACE_MS + 1000);

async function fixture() {
  const [owner, friend, organizer] = await Promise.all([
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
  return { owner, friend, organizer, item };
}

async function soloClaim(itemId: string, userId: string) {
  await prisma.wishlistClaim.create({
    data: {
      wishlistItemId: itemId,
      claimedByUserId: userId,
      outcomeFeedback: 'LOVED',
    },
  });
}

async function poolWithIdea(
  itemId: string,
  recipientId: string,
  organizerId: string,
  status: string,
) {
  const pool = await prisma.pool.create({
    data: { title: 'Birthday pool', organizerId, recipientUserId: recipientId },
  });
  const idea = await prisma.giftIdea.create({
    data: {
      poolId: pool.id,
      proposedById: organizerId,
      name: 'Pot',
      wishlistItemId: itemId,
    },
  });
  await prisma.pool.update({
    where: { id: pool.id },
    data:
      status === 'OPEN'
        ? {}
        : { status, chosenIdeaId: idea.id, decidedAt: new Date() },
  });
  return pool;
}

const itemStatus = async (id: string) =>
  (
    await prisma.wishlistItem.findUnique({
      where: { id },
      select: { status: true },
    })
  )?.status;
const claimOn = (id: string) =>
  prisma.wishlistClaim.findUnique({ where: { wishlistItemId: id } });

async function finalized(transitionId: string | null) {
  expect(transitionId).not.toBeNull();
  return finalizeItemTransition(transitionId!, afterGrace());
}

describe('owner actions', () => {
  it('moves a received item to Past items and leaves the claim alone until the window closes', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);

    const result = await markItemReceived(owner.id, item.id);

    expect(result).toMatchObject({ ok: true, status: 'ARCHIVED' });
    expect(await itemStatus(item.id)).toBe('ARCHIVED');
    expect((await claimOn(item.id))?.claimedByUserId).toBe(friend.id);
    expect(await prisma.wishlistClaimRecord.count()).toBe(0);
  });

  it('gives the owner the same answer whether the item was unclaimed, claimed by a friend, or held by a pool', async () => {
    const runs: Array<Array<unknown>> = [];
    for (const claim of ['none', 'solo', 'pool'] as const) {
      const { owner, friend, organizer, item } = await fixture();
      if (claim === 'solo') await soloClaim(item.id, friend.id);
      if (claim === 'pool') {
        const pool = await poolWithIdea(
          item.id,
          owner.id,
          organizer.id,
          'DECIDED',
        );
        await prisma.wishlistClaim.create({
          data: { wishlistItemId: item.id, poolId: pool.id },
        });
      }
      const run: Array<unknown> = [];
      for (const act of [markItemReceived, restoreItem, markItemNotWanted]) {
        const result = await act(owner.id, item.id);
        run.push(
          result.ok
            ? { ...result, transitionId: typeof result.transitionId }
            : result,
        );
      }
      runs.push(run);
    }
    const [unclaimed, ...claimed] = runs;
    for (const run of claimed) expect(run).toEqual(unclaimed);
  });

  it('refuses an item the caller does not own', async () => {
    const { friend, item } = await fixture();
    await expect(markItemReceived(friend.id, item.id)).resolves.toEqual({
      ok: false,
      reason: 'not-found',
    });
    expect(await itemStatus(item.id)).toBe('ACTIVE');
  });

  it('refuses to mark an item as received once its removal has gone through', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const removal = await markItemNotWanted(owner.id, item.id);
    await finalized(removal.ok ? removal.transitionId : null);
    await expect(markItemReceived(owner.id, item.id)).resolves.toEqual({
      ok: false,
      reason: 'not-found',
    });
  });

  it('repeating the same action inside the window keeps one pending transition', async () => {
    const { owner, item } = await fixture();
    const first = await markItemReceived(owner.id, item.id);
    const second = await markItemReceived(owner.id, item.id);
    expect(second).toEqual(first);
    expect(await prisma.wishlistItemTransition.count()).toBe(1);
  });

  it('undo inside the window reverts silently and leaves nothing to finalize', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const removal = await markItemNotWanted(owner.id, item.id);

    await expect(restoreItem(owner.id, item.id)).resolves.toEqual({
      ok: true,
      status: 'ACTIVE',
      transitionId: null,
    });

    expect(await itemStatus(item.id)).toBe('ACTIVE');
    expect(
      removal.ok &&
        (await finalizeItemTransition(removal.transitionId!, afterGrace())),
    ).toBeNull();
    expect((await claimOn(item.id))?.claimedByUserId).toBe(friend.id);
  });

  it('switching from received to not wanted inside the window reads as one removal from the wishlist', async () => {
    const { owner, item } = await fixture();
    await markItemReceived(owner.id, item.id);
    const removal = await markItemNotWanted(owner.id, item.id);

    const live = await prisma.wishlistItemTransition.findMany({
      where: { undoneAt: null },
    });
    expect(live).toEqual([
      expect.objectContaining({
        id: removal.ok && removal.transitionId,
        kind: 'NOT_WANTED',
        fromStatus: 'ACTIVE',
      }),
    ]);
  });
});

describe('undo, as a move back to where the item was', () => {
  it('returns a Past item the owner said they no longer want to Past items, silently', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const received = await markItemReceived(owner.id, item.id);
    await finalized(received.ok ? received.transitionId : null);
    const removal = await markItemNotWanted(owner.id, item.id);

    await expect(markItemReceived(owner.id, item.id)).resolves.toEqual({
      ok: true,
      status: 'ARCHIVED',
      transitionId: null,
    });
    expect(
      removal.ok &&
        (await finalizeItemTransition(removal.transitionId!, afterGrace())),
    ).toBeNull();
  });

  it('brings back a put-back that a quick "Already got it" cancelled', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const received = await markItemReceived(owner.id, item.id);
    await finalized(received.ok ? received.transitionId : null);
    await restoreItem(owner.id, item.id);
    await markItemReceived(owner.id, item.id);

    const undo = await restoreItem(owner.id, item.id);

    expect(undo).toMatchObject({ ok: true, status: 'ACTIVE' });
    const done = await finalized(undo.ok ? undo.transitionId : null);
    expect(done?.reinstatedClaim?.claimedByUserId).toBe(friend.id);
  });
});

describe('finalizeItemTransition', () => {
  it('does nothing before the window closes, and nothing the second time', async () => {
    const { owner, item } = await fixture();
    const result = await markItemReceived(owner.id, item.id);
    const id = result.ok ? result.transitionId! : '';

    expect(await finalizeItemTransition(id)).toBeNull();
    expect(await finalizeItemTransition(id, afterGrace())).not.toBeNull();
    expect(await finalizeItemTransition(id, afterGrace())).toBeNull();
  });

  it('turns a received item’s solo claim into a record and keeps its feedback', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const result = await markItemReceived(owner.id, item.id);

    const done = await finalized(result.ok ? result.transitionId : null);

    expect(done).toMatchObject({
      kind: 'RECEIVED',
      ownerId: owner.id,
      endedClaim: { claimedByUserId: friend.id },
      transferredToPool: null,
      hardDeleted: false,
    });
    expect(await claimOn(item.id)).toBeNull();
    const record = await prisma.wishlistClaimRecord.findUniqueOrThrow({
      where: { id: done!.endedClaim!.recordId },
    });
    expect(record).toMatchObject({
      claimedByUserId: friend.id,
      endedBy: 'RECEIVED',
      giverConfirmed: null,
      outcomeFeedback: 'LOVED',
    });
  });

  it('hands the item to a pool that was waiting behind the solo claim', async () => {
    const { owner, friend, organizer, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const pool = await poolWithIdea(item.id, owner.id, organizer.id, 'DECIDED');
    const result = await markItemReceived(owner.id, item.id);

    const done = await finalized(result.ok ? result.transitionId : null);

    expect(done?.transferredToPool?.poolId).toBe(pool.id);
    expect((await claimOn(item.id))?.poolId).toBe(pool.id);
  });

  it.each(['DECIDED', 'PURCHASED', 'DELIVERED'])(
    'never touches a claim held by a %s pool',
    async (status) => {
      const { owner, organizer, item } = await fixture();
      const pool = await poolWithIdea(item.id, owner.id, organizer.id, status);
      await prisma.wishlistClaim.create({
        data: { wishlistItemId: item.id, poolId: pool.id },
      });

      for (const act of [markItemReceived, markItemNotWanted]) {
        const result = await act(owner.id, item.id);
        const done = await finalized(result.ok ? result.transitionId : null);
        expect(done).toMatchObject({
          endedClaim: null,
          transferredToPool: null,
          hardDeleted: false,
        });
        expect((await claimOn(item.id))?.poolId).toBe(pool.id);
      }
      expect(
        (await prisma.pool.findUniqueOrThrow({ where: { id: pool.id } }))
          .status,
      ).toBe(status);
    },
  );

  it('hard-deletes a removed item nothing refers to', async () => {
    const { owner, item } = await fixture();
    const result = await markItemNotWanted(owner.id, item.id);

    const done = await finalized(result.ok ? result.transitionId : null);

    expect(done?.hardDeleted).toBe(true);
    expect(
      await prisma.wishlistItem.findUnique({ where: { id: item.id } }),
    ).toBeNull();
  });

  it('keeps a removed item a friend had claimed, and records the claim as withdrawn', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const result = await markItemNotWanted(owner.id, item.id);

    const done = await finalized(result.ok ? result.transitionId : null);

    expect(done).toMatchObject({
      hardDeleted: false,
      endedClaim: { claimedByUserId: friend.id },
    });
    expect(await itemStatus(item.id)).toBe('REMOVED');
    expect(await prisma.wishlistClaimRecord.findFirst()).toMatchObject({
      endedBy: 'WITHDRAWN',
    });
  });

  it('keeps a removed item that an open pool is still considering', async () => {
    const { owner, organizer, item } = await fixture();
    await poolWithIdea(item.id, owner.id, organizer.id, 'OPEN');
    const result = await markItemNotWanted(owner.id, item.id);

    const done = await finalized(result.ok ? result.transitionId : null);

    expect(done?.hardDeleted).toBe(false);
    expect(await itemStatus(item.id)).toBe('REMOVED');
    expect(
      await prisma.giftIdea.count({ where: { wishlistItemId: item.id } }),
    ).toBe(1);
  });
});

describe('restoring after the window', () => {
  async function receivedAndFinalized() {
    const ctx = await fixture();
    await soloClaim(ctx.item.id, ctx.friend.id);
    const removal = await markItemReceived(ctx.owner.id, ctx.item.id);
    const done = await finalized(removal.ok ? removal.transitionId : null);
    return { ...ctx, recordId: done!.endedClaim!.recordId };
  }

  it('gives the claim back to the friend who held it', async () => {
    const { owner, friend, item } = await receivedAndFinalized();
    const restore = await restoreItem(owner.id, item.id);
    expect(restore).toMatchObject({ ok: true, status: 'ACTIVE' });
    expect(await claimOn(item.id)).toBeNull();

    const done = await finalized(restore.ok ? restore.transitionId : null);

    expect(done?.reinstatedClaim?.claimedByUserId).toBe(friend.id);
    expect((await claimOn(item.id))?.claimedByUserId).toBe(friend.id);
  });

  it('returns the item unclaimed when the friend said the gift was not from them', async () => {
    const { owner, item, recordId } = await receivedAndFinalized();
    await prisma.wishlistClaimRecord.update({
      where: { id: recordId },
      data: { giverConfirmed: 'NO', giverConfirmedAt: new Date() },
    });
    const restore = await restoreItem(owner.id, item.id);

    const done = await finalized(restore.ok ? restore.transitionId : null);

    expect(done?.reinstatedClaim).toBeNull();
    expect(await claimOn(item.id)).toBeNull();
  });

  it('leaves a pool that inherited the item in place', async () => {
    const { owner, friend, organizer, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const pool = await poolWithIdea(item.id, owner.id, organizer.id, 'DECIDED');
    const removal = await markItemReceived(owner.id, item.id);
    await finalized(removal.ok ? removal.transitionId : null);
    const restore = await restoreItem(owner.id, item.id);

    const done = await finalized(restore.ok ? restore.transitionId : null);

    expect(done?.reinstatedClaim).toBeNull();
    expect((await claimOn(item.id))?.poolId).toBe(pool.id);
  });

  it('does not bring back a claim the friend released before a later removal', async () => {
    const { owner, friend, item } = await receivedAndFinalized();
    const firstRestore = await restoreItem(owner.id, item.id);
    await finalized(firstRestore.ok ? firstRestore.transitionId : null);
    await releaseUserClaim(item.id, friend.id);
    const secondRemoval = await markItemReceived(owner.id, item.id);
    await finalized(secondRemoval.ok ? secondRemoval.transitionId : null);
    const secondRestore = await restoreItem(owner.id, item.id);

    const done = await finalized(
      secondRestore.ok ? secondRestore.transitionId : null,
    );

    expect(done?.reinstatedClaim).toBeNull();
    expect(await claimOn(item.id)).toBeNull();
  });

  it('lets the owner mark a brought-back removed item as received before the restore goes through', async () => {
    const { owner, friend, item } = await fixture();
    await soloClaim(item.id, friend.id);
    const removal = await markItemNotWanted(owner.id, item.id);
    await finalized(removal.ok ? removal.transitionId : null);
    const restore = await restoreItem(owner.id, item.id);

    const received = await markItemReceived(owner.id, item.id);

    expect(received).toMatchObject({ ok: true, status: 'ARCHIVED' });
    expect(await itemStatus(item.id)).toBe('ARCHIVED');
    expect(
      restore.ok &&
        (await finalizeItemTransition(restore.transitionId!, afterGrace())),
    ).toBeNull();
    const done = await finalized(received.ok ? received.transitionId : null);
    expect(done).toMatchObject({
      kind: 'RECEIVED',
      endedClaim: null,
      reinstatedClaim: null,
    });
    expect(await claimOn(item.id)).toBeNull();
  });

  it('restores an item archived before transitions existed, with no claim to hand back', async () => {
    const { owner, item } = await fixture();
    await prisma.wishlistItem.update({
      where: { id: item.id },
      data: { status: 'ARCHIVED' },
    });
    const restore = await restoreItem(owner.id, item.id);

    const done = await finalized(restore.ok ? restore.transitionId : null);

    expect(done).toMatchObject({ kind: 'RESTORED', reinstatedClaim: null });
    expect(await itemStatus(item.id)).toBe('ACTIVE');
  });
});

describe('loadOwnerRemovals', () => {
  it('reports a removal only once its window has passed, and drops it when the item comes back', async () => {
    const { owner, item } = await fixture();
    const received = await markItemReceived(owner.id, item.id);
    expect(received.ok).toBe(true);
    if (!received.ok) return;

    expect(await loadOwnerRemovals([item.id])).toEqual(new Map());
    await finalized(received.transitionId);
    expect(await loadOwnerRemovals([item.id])).toEqual(
      new Map([[item.id, 'RECEIVED']]),
    );

    const restored = await restoreItem(owner.id, item.id);
    expect(await loadOwnerRemovals([item.id])).toEqual(new Map());
    if (restored.ok) await finalized(restored.transitionId);
    expect(await loadOwnerRemovals([item.id])).toEqual(new Map());
  });

  it('keeps reporting a removed item that a pool idea still points at', async () => {
    const { owner, organizer, item } = await fixture();
    await poolWithIdea(item.id, owner.id, organizer.id, 'OPEN');
    const removed = await markItemNotWanted(owner.id, item.id);
    if (!removed.ok) throw new Error('removal refused');
    expect((await finalized(removed.transitionId))?.hardDeleted).toBe(false);

    expect(await loadOwnerRemovals([item.id])).toEqual(
      new Map([[item.id, 'NOT_WANTED']]),
    );
  });

  it('says nothing about items archived before removals were recorded', async () => {
    const { item } = await fixture();
    await prisma.wishlistItem.update({
      where: { id: item.id },
      data: { status: 'ARCHIVED' },
    });

    expect(await loadOwnerRemovals([item.id])).toEqual(new Map());
  });
});
