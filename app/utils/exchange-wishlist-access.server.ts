import { type Prisma } from '@prisma/client';
import { prisma } from '#app/utils/db.server.ts';
import { EXCHANGE_STATUS } from '#app/utils/exchange-constants.ts';

// A gifter may read their giftee's wishlist for the lifetime of a drawn
// exchange, even when they are not friends. Access ends when the exchange
// leaves DRAWN (revealed, finished or cancelled) or the assignment is
// superseded by a splice. Kept in its own file so `friends.server.ts` can call
// it without importing the whole exchanges module (which imports friends).
//
// Every wishlist access rule has to honour this grant: the friend wishlist
// page, claiming an item, its images, and the owner-side cleanup that releases
// claims held by people who lost access. Use these two helpers rather than
// restating the condition.
function liveGifteeAssignment(
  ownerId: string,
): Prisma.ExchangeAssignmentWhereInput {
  return {
    gifteeId: ownerId,
    supersededAt: null,
    exchange: { status: EXCHANGE_STATUS.DRAWN },
  };
}

export async function isActiveExchangeGifterOf(
  viewerId: string,
  ownerId: string,
): Promise<boolean> {
  if (viewerId === ownerId) return false;
  const live = await prisma.exchangeAssignment.findFirst({
    where: { gifterId: viewerId, ...liveGifteeAssignment(ownerId) },
    select: { id: true },
  });
  return live !== null;
}

// The same grant as a `User` filter, for queries that select many users at
// once (e.g. "every claimant who still has access to this owner's wishlist").
export function activeExchangeGifterOfWhere(
  ownerId: string,
): Prisma.UserWhereInput {
  return {
    exchangeAssignmentsAsGifter: { some: liveGifteeAssignment(ownerId) },
  };
}
