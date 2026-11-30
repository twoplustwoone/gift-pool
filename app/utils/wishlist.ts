import { type Prisma } from '@prisma/client';
import { z } from 'zod';

// Owners move items between these two. REMOVED is deliberately absent: only
// the item lifecycle module sets it, never the status route.
export const wishlistItemStatuses = ['ACTIVE', 'ARCHIVED'] as const;

export const wishlistItemStatusSchema = z.enum(wishlistItemStatuses);

export type WishlistItemStatusValue = (typeof wishlistItemStatuses)[number];

export const REMOVED_WISHLIST_ITEM_STATUS = 'REMOVED';

// What an owner can do to an item from the wishlist or Past items. The
// toast's Undo is one of these too: the move back to where the item was.
export const ownerItemChanges = ['RECEIVED', 'NOT_WANTED', 'RESTORED'] as const;
export type OwnerItemChange = (typeof ownerItemChanges)[number];

/** Why an item came off its owner's wishlist, as the people planning around it see it. */
export type OwnerRemoval = 'RECEIVED' | 'NOT_WANTED';

// An item the owner no longer wants stays in the table while a claim or a
// pool idea still points at it. Owner- and friend-facing reads spread this so
// a removed item looks deleted. wishlist-item-read-guard.test.ts enforces it.
export const visibleWishlistItemWhere = {
  status: { not: REMOVED_WISHLIST_ITEM_STATUS },
} satisfies Prisma.WishlistItemWhereInput;

export function isWishlistItemActive(status?: WishlistItemStatusValue | null) {
  return status === 'ACTIVE';
}
