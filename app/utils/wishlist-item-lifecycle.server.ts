/**
 * What happens when an owner takes an item off their wishlist or puts it back.
 *
 * Every owner action writes a WishlistItemTransition and flips the item's
 * status, and nothing else. Claims, pools and notifications are untouched
 * until `finalizeItemTransition` runs after the grace window. An undo inside
 * the window is therefore just a status revert that nobody hears about.
 *
 * At most one transition per item is pending. A new action on an item whose
 * latest transition is still pending replaces it rather than stacking on top,
 * so "Already got it" then "Undo" leaves no trace, and "Already got it" then
 * "Don't want it anymore" reads as one removal.
 *
 * Owner-facing results never depend on whether the item was claimed. A
 * difference there, in shape or timing, would tell the owner someone had
 * claimed it.
 */
import { prisma } from './db.server.ts';
import {
  CLAIM_TRANSACTION_OPTIONS,
  endSoloClaimInTx,
  reinstateSoloClaimInTx,
} from './wishlist-claims.server.ts';
import {
  REMOVED_WISHLIST_ITEM_STATUS,
  type OwnerRemoval,
  type WishlistItemStatusValue,
} from './wishlist.ts';

export const ITEM_TRANSITION_GRACE_MS = 5 * 60 * 1000;

type ItemStatus = WishlistItemStatusValue | typeof REMOVED_WISHLIST_ITEM_STATUS;

export type ItemTransitionKind = 'RECEIVED' | 'NOT_WANTED' | 'RESTORED';

const TRANSITIONS: Record<
  ItemTransitionKind,
  { from: ReadonlyArray<ItemStatus>; to: ItemStatus }
> = {
  RECEIVED: { from: ['ACTIVE'], to: 'ARCHIVED' },
  NOT_WANTED: {
    from: ['ACTIVE', 'ARCHIVED'],
    to: REMOVED_WISHLIST_ITEM_STATUS,
  },
  RESTORED: { from: ['ARCHIVED', REMOVED_WISHLIST_ITEM_STATUS], to: 'ACTIVE' },
};

const REMOVAL_KINDS: ReadonlyArray<string> = ['RECEIVED', 'NOT_WANTED'];

export type OwnerItemTransitionResult =
  | { ok: true; status: ItemStatus; transitionId: string | null }
  | { ok: false; reason: 'not-found' };

async function transitionItem(
  ownerId: string,
  wishlistItemId: string,
  kind: ItemTransitionKind,
): Promise<OwnerItemTransitionResult> {
  const rule = TRANSITIONS[kind];
  return prisma.$transaction(async (tx) => {
    const [item, head] = await Promise.all([
      // includes-removed-wishlist-items: restoring brings back a removed item.
      tx.wishlistItem.findFirst({
        where: { id: wishlistItemId, ownerId },
        select: { status: true },
      }),
      tx.wishlistItemTransition.findFirst({
        where: {
          wishlistItemId,
          undoneAt: null,
          next: { none: { undoneAt: null } },
        },
        select: {
          id: true,
          kind: true,
          fromStatus: true,
          previousId: true,
          finalizedAt: true,
        },
      }),
    ]);
    if (!item) return { ok: false, reason: 'not-found' };

    const pending = head && !head.finalizedAt ? head : null;
    if (pending?.kind === kind) {
      return { ok: true, status: rule.to, transitionId: pending.id };
    }

    const base = pending
      ? {
          status: pending.fromStatus as ItemStatus,
          previousId: pending.previousId,
        }
      : { status: item.status as ItemStatus, previousId: head?.id ?? null };

    // A late undo can leave a removed item ACTIVE behind a pending restore.
    // What the owner sees decides the action, so "Already got it" still works.
    if (
      base.status !== rule.to &&
      !rule.from.includes(base.status) &&
      !rule.from.includes(item.status as ItemStatus)
    ) {
      return { ok: false, reason: 'not-found' };
    }
    if (pending) {
      await tx.wishlistItemTransition.update({
        where: { id: pending.id },
        data: { undoneAt: new Date() },
      });
    }

    let transitionId: string | null = null;
    if (base.status !== rule.to) {
      const created = await tx.wishlistItemTransition.create({
        data: {
          wishlistItemId,
          kind,
          fromStatus: base.status,
          previousId: base.previousId,
        },
        select: { id: true },
      });
      transitionId = created.id;
    }
    if (item.status !== rule.to) {
      await tx.wishlistItem.update({
        where: { id: wishlistItemId },
        data: { status: rule.to },
      });
    }
    return { ok: true, status: rule.to, transitionId };
  }, CLAIM_TRANSACTION_OPTIONS);
}

/** "Already got it": the item moves to Past items. */
export function markItemReceived(ownerId: string, wishlistItemId: string) {
  return transitionItem(ownerId, wishlistItemId, 'RECEIVED');
}

/** "Don't want it anymore": the item leaves every owner and friend view. */
export function markItemNotWanted(ownerId: string, wishlistItemId: string) {
  return transitionItem(ownerId, wishlistItemId, 'NOT_WANTED');
}

/**
 * Puts the item back on the wishlist. Inside the grace window this is the
 * undo for the removal; after it, it is a restore that hands the claim back.
 */
export function restoreItem(ownerId: string, wishlistItemId: string) {
  return transitionItem(ownerId, wishlistItemId, 'RESTORED');
}

/**
 * Which of these items their owner has taken off the wishlist, and why, for
 * the people planning a gift around them. Only a finalized removal counts:
 * while the owner can still undo, nobody else hears about it, so nothing
 * shows either. Legacy archived items have no transition and are left out.
 */
export async function loadOwnerRemovals(
  wishlistItemIds: ReadonlyArray<string>,
): Promise<Map<string, OwnerRemoval>> {
  if (wishlistItemIds.length === 0) return new Map();
  // includes-removed-wishlist-items: pools still plan around removed items
  const items = await prisma.wishlistItem.findMany({
    where: {
      id: { in: [...wishlistItemIds] },
      status: { in: ['ARCHIVED', REMOVED_WISHLIST_ITEM_STATUS] },
    },
    select: {
      id: true,
      transitions: {
        where: { undoneAt: null },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { kind: true, finalizedAt: true },
      },
    },
  });
  const removals = new Map<string, OwnerRemoval>();
  for (const item of items) {
    const head = item.transitions[0];
    if (!head?.finalizedAt) continue;
    if (head.kind !== 'RECEIVED' && head.kind !== 'NOT_WANTED') continue;
    removals.set(item.id, head.kind);
  }
  return removals;
}

export type FinalizedItemTransition = {
  transitionId: string;
  kind: ItemTransitionKind;
  wishlistItemId: string;
  ownerId: string;
  endedClaim: {
    recordId: string;
    claimId: string;
    claimedByUserId: string;
  } | null;
  reinstatedClaim: { recordId: string; claimedByUserId: string } | null;
  transferredToPool: { poolId: string; claimId: string } | null;
  hardDeleted: boolean;
};

/**
 * Applies a transition's effects once its grace window has passed: ends or
 * reinstates the solo claim, and hard-deletes a removed item nothing refers
 * to. Returns null when the transition was undone, already finalized, or is
 * not due yet, so running it twice changes nothing. Sends no notifications;
 * the caller fans out from the result after this commits.
 */
export async function finalizeItemTransition(
  transitionId: string,
  now: Date = new Date(),
): Promise<FinalizedItemTransition | null> {
  return prisma.$transaction(async (tx) => {
    const transition = await tx.wishlistItemTransition.findUnique({
      where: { id: transitionId },
      select: {
        id: true,
        kind: true,
        createdAt: true,
        undoneAt: true,
        finalizedAt: true,
        previousId: true,
        wishlistItemId: true,
        wishlistItem: { select: { ownerId: true } },
      },
    });
    if (!transition || transition.undoneAt || transition.finalizedAt)
      return null;
    if (
      now.getTime() - transition.createdAt.getTime() <
      ITEM_TRANSITION_GRACE_MS
    ) {
      return null;
    }

    await tx.wishlistItemTransition.update({
      where: { id: transitionId },
      data: { finalizedAt: now },
    });

    const kind = transition.kind as ItemTransitionKind;
    const itemId = transition.wishlistItemId;
    const result: FinalizedItemTransition = {
      transitionId,
      kind,
      wishlistItemId: itemId,
      ownerId: transition.wishlistItem.ownerId,
      endedClaim: null,
      reinstatedClaim: null,
      transferredToPool: null,
      hardDeleted: false,
    };

    if (kind === 'RESTORED') {
      const removals: Array<string> = [];
      let cursor = transition.previousId;
      while (cursor) {
        const step = await tx.wishlistItemTransition.findUnique({
          where: { id: cursor },
          select: { id: true, kind: true, previousId: true },
        });
        if (!step || !REMOVAL_KINDS.includes(step.kind)) break;
        removals.push(step.id);
        cursor = step.previousId;
      }
      result.reinstatedClaim = await reinstateSoloClaimInTx(
        tx,
        itemId,
        removals,
      );
      return result;
    }

    const ended = await endSoloClaimInTx(tx, itemId, {
      endedBy: kind === 'RECEIVED' ? 'RECEIVED' : 'WITHDRAWN',
      transitionId,
    });
    result.endedClaim = ended.record && {
      recordId: ended.record.id,
      claimId: ended.record.claimId,
      claimedByUserId: ended.record.claimedByUserId,
    };
    result.transferredToPool = ended.settlement;

    if (kind === 'NOT_WANTED') {
      const [records, claims, ideas] = await Promise.all([
        tx.wishlistClaimRecord.count({ where: { wishlistItemId: itemId } }),
        tx.wishlistClaim.count({ where: { wishlistItemId: itemId } }),
        tx.giftIdea.count({ where: { wishlistItemId: itemId } }),
      ]);
      if (records + claims + ideas === 0) {
        await tx.wishlistItem.delete({ where: { id: itemId } });
        result.hardDeleted = true;
      }
    }
    return result;
  }, CLAIM_TRANSACTION_OPTIONS);
}
