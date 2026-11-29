/**
 * Finalizes owner item actions once their undo window has passed, then tells
 * the people who were planning to give the item.
 *
 * Runs in-process on the LiteFS primary every minute. An idle tick is one
 * indexed read and no writes, so it costs nothing in replication, and it runs
 * with tracing suppressed so a parentless tick never becomes a Sentry
 * transaction. Finalizing is idempotent (`finalizedAt`) and every send is
 * ledger-keyed per transition, so a double tick or a failover mid-sweep
 * cannot double-send.
 */
import * as Sentry from '@sentry/react-router';
import { queueLogEvent } from './analytics.server.ts';
import { prisma } from './db.server.ts';
import { getInstanceInfo } from './litefs.server.ts';
import {
  NOTIFICATION_TYPES,
  type NotificationIntent,
} from './notification-catalog.ts';
import { queueNotification } from './notification-dispatcher.server.ts';
import { resolveNotificationPoliciesForUsers } from './notification-policy.server.ts';
import { POOL_STATUS } from './pool-constants.ts';
import { resolveWishlistClaimConflictNotifications } from './pool.server.ts';
import { POOL_INTENT_STATUSES } from './wishlist-claims.server.ts';
import {
  ITEM_TRANSITION_GRACE_MS,
  finalizeItemTransition,
  type FinalizedItemTransition,
} from './wishlist-item-lifecycle.server.ts';

export const ITEM_TRANSITION_SWEEP_INTERVAL_MS = 60 * 1000;
const SWEEP_BATCH_SIZE = 25;

const ANALYTICS_EVENT = {
  RECEIVED: 'wishlist_item_received',
  NOT_WANTED: 'wishlist_item_not_wanted',
  RESTORED: 'wishlist_item_restored',
} as const;

const CLAIMANT_NOTIFICATION = {
  RECEIVED: NOTIFICATION_TYPES.CLAIMED_ITEM_RECEIVED,
  NOT_WANTED: NOTIFICATION_TYPES.CLAIMED_ITEM_REMOVED,
  RESTORED: NOTIFICATION_TYPES.CLAIMED_ITEM_RESTORED,
} as const;

const POOL_NOTIFICATION = {
  RECEIVED: NOTIFICATION_TYPES.POOL_ITEM_RECEIVED,
  NOT_WANTED: NOTIFICATION_TYPES.POOL_ITEM_REMOVED,
  RESTORED: NOTIFICATION_TYPES.POOL_ITEM_RESTORED,
} as const;

const IDEA_STAGE_STATUSES: ReadonlyArray<string> = [
  POOL_STATUS.OPEN,
  POOL_STATUS.VOTING,
];

export type TransitionAnnouncement = {
  claimantUserId: string | null;
  poolIds: Array<string>;
};

/**
 * Sends the notices for one finalized transition and logs its analytics
 * event. The audience is whoever is planning the item now, not at tap time.
 * Pools weighing or holding the item hear every change, put-backs included,
 * so a pool told the owner already has it also learns it is wanted again.
 */
export async function announceFinalizedTransition(
  result: FinalizedItemTransition,
): Promise<TransitionAnnouncement> {
  const announcement: TransitionAnnouncement = {
    claimantUserId: null,
    poolIds: [],
  };

  // Null once hard-deleted: nothing referred to that item, so nobody was
  // planning it.
  // includes-removed-wishlist-items: the notice is about a removed item.
  const item = await prisma.wishlistItem.findUnique({
    where: { id: result.wishlistItemId },
    select: {
      title: true,
      owner: { select: { name: true, username: true } },
    },
  });

  if (item) {
    const recipientName = item.owner.name?.trim() || item.owner.username;
    const claimant = result.endedClaim ?? result.reinstatedClaim;
    if (claimant && claimant.claimedByUserId !== result.ownerId) {
      announcement.claimantUserId = claimant.claimedByUserId;
      queueNotification({
        userId: claimant.claimedByUserId,
        type: CLAIMANT_NOTIFICATION[result.kind],
        payload: {
          transitionId: result.transitionId,
          wishlistItemId: result.wishlistItemId,
          itemTitle: item.title,
          recipientName,
          recipientUsername: item.owner.username,
          recordId: claimant.recordId,
        },
      });
    }
    // The ended claim's Keep/Release conflict notice would now fail as stale.
    if (result.endedClaim) {
      await resolveWishlistClaimConflictNotifications(
        result.endedClaim.claimedByUserId,
        result.endedClaim.claimId,
      );
    }

    announcement.poolIds = await notifyPools(result, {
      itemTitle: item.title,
      recipientName,
      type: POOL_NOTIFICATION[result.kind],
    });
  }

  queueLogEvent({
    name: ANALYTICS_EVENT[result.kind],
    source: 'server',
    userId: result.ownerId,
    properties: {
      transitionId: result.transitionId,
      wishlistItemId: result.wishlistItemId,
      claimEnded: result.endedClaim !== null,
      claimReinstated: result.reinstatedClaim !== null,
      transferredToPool: result.transferredToPool !== null,
      hardDeleted: result.hardDeleted,
      poolsNotified: announcement.poolIds.length,
    },
  });

  return announcement;
}

async function notifyPools(
  result: FinalizedItemTransition,
  copy: {
    itemTitle: string;
    recipientName: string;
    type: (typeof POOL_NOTIFICATION)[keyof typeof POOL_NOTIFICATION];
  },
): Promise<Array<string>> {
  // Pools still weighing the item as an idea, and pools that chose it. A
  // pool that chose something else is not planning this item.
  const pools = await prisma.pool.findMany({
    where: {
      OR: [
        {
          status: { in: [...IDEA_STAGE_STATUSES] },
          ideas: { some: { wishlistItemId: result.wishlistItemId } },
        },
        {
          status: { in: [...POOL_INTENT_STATUSES] },
          chosenIdea: { wishlistItemId: result.wishlistItemId },
        },
      ],
    },
    select: {
      id: true,
      title: true,
      status: true,
      organizerId: true,
      contributors: { select: { userId: true } },
    },
  });

  const notified: Array<string> = [];
  for (const pool of pools) {
    const userIds = pool.contributors
      .map((contributor) => contributor.userId)
      .filter((userId) => userId !== result.ownerId);
    if (userIds.length === 0) continue;
    const context = { kind: 'POOL', poolId: pool.id } as const;
    const policies = await resolveNotificationPoliciesForUsers({
      userIds,
      type: copy.type,
      context,
    });
    for (const userId of userIds) {
      const policy = policies.get(userId);
      queueNotification(
        {
          userId,
          type: copy.type,
          context,
          payload: {
            transitionId: result.transitionId,
            wishlistItemId: result.wishlistItemId,
            itemTitle: copy.itemTitle,
            recipientName: copy.recipientName,
            poolId: pool.id,
            poolTitle: pool.title,
            stage: IDEA_STAGE_STATUSES.includes(pool.status)
              ? 'IDEA'
              : 'CHOSEN',
            askManager: userId === pool.organizerId,
          },
        } as NotificationIntent<typeof copy.type>,
        policy ? { policy } : undefined,
      );
    }
    notified.push(pool.id);
  }
  return notified;
}

/**
 * Finalizes every transition whose window has closed, oldest first, and
 * announces each one. A failing transition goes to Sentry and does not stop
 * the rest. If it failed before finalizing, the next tick retries it. If the
 * announcement failed after, its notices are lost: delivery is at-most-once
 * here, as in every other fan-out that runs after its transaction commits.
 */
export async function runItemTransitionSweep(
  now: Date = new Date(),
): Promise<{ finalized: number }> {
  const due = await prisma.wishlistItemTransition.findMany({
    where: {
      finalizedAt: null,
      undoneAt: null,
      createdAt: { lte: new Date(now.getTime() - ITEM_TRANSITION_GRACE_MS) },
    },
    orderBy: { createdAt: 'asc' },
    take: SWEEP_BATCH_SIZE,
    select: { id: true },
  });

  let finalized = 0;
  for (const { id } of due) {
    try {
      const result = await finalizeItemTransition(id, now);
      if (!result) continue;
      finalized += 1;
      await announceFinalizedTransition(result);
    } catch (error) {
      Sentry.captureException(error, { extra: { transitionId: id } });
    }
  }
  if (finalized > 0) {
    console.info(`item-transition sweep: finalized ${finalized}`);
  }
  return { finalized };
}

/** One tick: primary only, untraced, never throws. */
export async function itemTransitionSweepTick(): Promise<void> {
  try {
    await Sentry.suppressTracing(async () => {
      const { currentIsPrimary } = await getInstanceInfo();
      if (!currentIsPrimary) return;
      await runItemTransitionSweep();
    });
  } catch (error) {
    Sentry.captureException(error);
  }
}

const sweepState = globalThis as typeof globalThis & {
  __itemTransitionSweep?: { timer: NodeJS.Timeout; running: boolean };
};

/**
 * Starts the interval once per process. Dev re-evaluates server modules on
 * change, so a previous interval is replaced rather than stacked.
 */
export function startItemTransitionSweep(): void {
  if (sweepState.__itemTransitionSweep) {
    clearInterval(sweepState.__itemTransitionSweep.timer);
  }
  const state = {
    running: false,
    timer: setInterval(() => {
      if (state.running) return;
      state.running = true;
      void itemTransitionSweepTick().finally(() => {
        state.running = false;
      });
    }, ITEM_TRANSITION_SWEEP_INTERVAL_MS),
  };
  state.timer.unref();
  sweepState.__itemTransitionSweep = state;
}
