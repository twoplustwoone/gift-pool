/**
 * Records the answer to "Was it from you?" (a friend whose claim closed
 * because the owner already has the item) or "Was it from your pool?" (the
 * organizer of a pool that chose it).
 *
 * The client sends only the notification and the answer. What to write is
 * read from the notification's own metadata, which the server wrote, so a
 * stale or forwarded request can never answer for a different claim. The
 * owner never sees an answer.
 */
import { queueLogEvent } from './analytics.server.ts';
import { prisma } from './db.server.ts';
import { NOTIFICATION_TYPES } from './notification-catalog.ts';
import { POOL_INTENT_STATUSES } from './wishlist-claims.server.ts';

export type GiverAnswer = 'YES' | 'NO';

export type GiverAnswerResult =
  | { ok: true; unreadCount: number }
  | { ok: false; reason: 'not-found' | 'stale'; unreadCount: number };

type Question =
  | { scope: 'SOLO'; recordId: string; wishlistItemId: string }
  | { scope: 'POOL'; poolId: string; wishlistItemId: string };

function readQuestion(type: string, metadata: string | null): Question | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(metadata ?? '') as Record<string, unknown>;
  } catch {
    return null;
  }
  const { recordId, poolId, wishlistItemId } = parsed;
  if (typeof wishlistItemId !== 'string') return null;
  if (
    type === NOTIFICATION_TYPES.CLAIMED_ITEM_RECEIVED &&
    typeof recordId === 'string'
  ) {
    return { scope: 'SOLO', recordId, wishlistItemId };
  }
  if (
    type === NOTIFICATION_TYPES.POOL_ITEM_RECEIVED &&
    typeof poolId === 'string'
  ) {
    return { scope: 'POOL', poolId, wishlistItemId };
  }
  return null;
}

/**
 * Writes the answer and removes the notification in one transaction. A
 * question that no longer applies (the record is gone, or the pool moved on
 * to another gift or another organizer) removes the notification and
 * writes nothing.
 */
export async function answerGiverQuestion(
  userId: string,
  notificationId: string,
  answer: GiverAnswer,
  now: Date = new Date(),
): Promise<GiverAnswerResult> {
  const outcome = await prisma.$transaction(async (tx) => {
    const notification = await tx.notification.findFirst({
      where: { id: notificationId, userId },
      select: { type: true, metadata: true },
    });
    const question =
      notification && readQuestion(notification.type, notification.metadata);
    if (!question) return { question: null, applied: false };

    let applied = false;
    if (question.scope === 'SOLO') {
      const { count } = await tx.wishlistClaimRecord.updateMany({
        where: {
          id: question.recordId,
          claimedByUserId: userId,
          endedBy: 'RECEIVED',
        },
        data: { giverConfirmed: answer, giverConfirmedAt: now },
      });
      applied = count === 1;
    } else {
      const { count } = await tx.pool.updateMany({
        where: {
          id: question.poolId,
          organizerId: userId,
          status: { in: [...POOL_INTENT_STATUSES] },
          chosenIdea: { wishlistItemId: question.wishlistItemId },
        },
        data: { receiptConfirmed: answer, receiptConfirmedAt: now },
      });
      applied = count === 1;
    }

    await tx.notification.delete({ where: { id: notificationId } });
    return { question, applied };
  });

  const unreadCount = await prisma.notification.count({
    where: { userId, status: 'UNREAD' },
  });
  if (!outcome.question) {
    return { ok: false, reason: 'not-found', unreadCount };
  }
  if (!outcome.applied) return { ok: false, reason: 'stale', unreadCount };

  queueLogEvent({
    name: 'claim_giver_confirmed',
    source: 'server',
    userId,
    properties: {
      answer,
      scope: outcome.question.scope,
      wishlistItemId: outcome.question.wishlistItemId,
      ...(outcome.question.scope === 'POOL'
        ? { poolId: outcome.question.poolId }
        : {}),
    },
  });
  return { ok: true, unreadCount };
}
