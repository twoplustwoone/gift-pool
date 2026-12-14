/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import {
  cleanupWishlistClaimsForOwner,
  usersShareWishlistAccess,
} from './wishlist.server.ts';

// A drawn exchange in which `gifter` drew `owner`. The two share no
// friendship and no group, as in a standalone exchange joined by link.
async function drawnExchange(
  gifterId: string,
  ownerId: string,
  status = 'DRAWN',
) {
  return prisma.exchange.create({
    data: {
      title: 'Standalone exchange',
      eventDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      organizerId: gifterId,
      status,
      drawnAt: new Date(),
      assignments: { create: { gifterId, gifteeId: ownerId } },
    },
  });
}

describe('usersShareWishlistAccess', () => {
  it('lets the person who drew the owner in a running exchange in, and only while it runs', async () => {
    const owner = await prisma.user.create({ data: createUser() });
    const gifter = await prisma.user.create({ data: createUser() });
    const stranger = await prisma.user.create({ data: createUser() });
    const exchange = await drawnExchange(gifter.id, owner.id);

    expect(
      await usersShareWishlistAccess({
        viewerId: gifter.id,
        ownerId: owner.id,
      }),
    ).toBe(true);
    // The grant is one-way and personal.
    expect(
      await usersShareWishlistAccess({
        viewerId: owner.id,
        ownerId: gifter.id,
      }),
    ).toBe(false);
    expect(
      await usersShareWishlistAccess({
        viewerId: stranger.id,
        ownerId: owner.id,
      }),
    ).toBe(false);

    await prisma.exchange.update({
      where: { id: exchange.id },
      data: { status: 'REVEALED' },
    });
    expect(
      await usersShareWishlistAccess({
        viewerId: gifter.id,
        ownerId: owner.id,
      }),
    ).toBe(false);
  });
});

describe('cleanupWishlistClaimsForOwner', () => {
  it('does not delete a pool-held claim, even though the pool has no claimedByUser relation', async () => {
    const owner = await prisma.user.create({ data: createUser() });
    const organizer = await prisma.user.create({ data: createUser() });
    const item = await prisma.wishlistItem.create({
      data: {
        ownerId: owner.id,
        title: 'Espresso machine',
        sortOrder: 0,
        type: 'text',
      },
    });
    const pool = await prisma.pool.create({
      data: { title: 'Espresso machine pool', organizerId: organizer.id },
    });
    const claim = await prisma.wishlistClaim.create({
      data: {
        wishlistItemId: item.id,
        poolId: pool.id,
      },
    });

    await cleanupWishlistClaimsForOwner(owner.id);

    const stillExists = await prisma.wishlistClaim.findUnique({
      where: { id: claim.id },
    });
    expect(stillExists).not.toBeNull();
  });

  it('still deletes a solo claim by a user who shares no friendship or group with the owner', async () => {
    const owner = await prisma.user.create({ data: createUser() });
    const stranger = await prisma.user.create({ data: createUser() });
    const item = await prisma.wishlistItem.create({
      data: {
        ownerId: owner.id,
        title: 'Espresso machine',
        sortOrder: 0,
        type: 'text',
      },
    });
    const claim = await prisma.wishlistClaim.create({
      data: {
        wishlistItemId: item.id,
        claimedByUserId: stranger.id,
      },
    });

    await cleanupWishlistClaimsForOwner(owner.id);

    const stillExists = await prisma.wishlistClaim.findUnique({
      where: { id: claim.id },
    });
    expect(stillExists).toBeNull();
  });

  it("keeps a claim held by the owner's gifter in a running exchange", async () => {
    const owner = await prisma.user.create({ data: createUser() });
    const gifter = await prisma.user.create({ data: createUser() });
    await drawnExchange(gifter.id, owner.id);
    const item = await prisma.wishlistItem.create({
      data: {
        ownerId: owner.id,
        title: 'Espresso machine',
        sortOrder: 0,
        type: 'text',
      },
    });
    const claim = await prisma.wishlistClaim.create({
      data: { wishlistItemId: item.id, claimedByUserId: gifter.id },
    });

    // Runs whenever the owner opens their own wishlist.
    await cleanupWishlistClaimsForOwner(owner.id);

    expect(
      await prisma.wishlistClaim.findUnique({ where: { id: claim.id } }),
    ).not.toBeNull();
  });

  it('releases that claim once the exchange is over and the access with it', async () => {
    const owner = await prisma.user.create({ data: createUser() });
    const gifter = await prisma.user.create({ data: createUser() });
    await drawnExchange(gifter.id, owner.id, 'CANCELLED');
    const item = await prisma.wishlistItem.create({
      data: {
        ownerId: owner.id,
        title: 'Espresso machine',
        sortOrder: 0,
        type: 'text',
      },
    });
    const claim = await prisma.wishlistClaim.create({
      data: { wishlistItemId: item.id, claimedByUserId: gifter.id },
    });

    await cleanupWishlistClaimsForOwner(owner.id);

    expect(
      await prisma.wishlistClaim.findUnique({ where: { id: claim.id } }),
    ).toBeNull();
  });

  it('settles a released solo claim onto a decided pool waiting behind it, instead of bare-deleting it', async () => {
    // Regression for the P1 finding: cleanupWishlistClaimsForOwner used to
    // call a bare wishlistClaim.deleteMany. If a decided pool was waiting
    // behind a solo claimant who had since lost wishlist access, the next
    // cleanup (which runs from wishlist loaders, i.e. on page views) deleted
    // that solo claim without settlement — freeing the item for anyone,
    // instead of transferring it to the pool that had already decided on it.
    const owner = await prisma.user.create({ data: createUser() });
    const stranger = await prisma.user.create({ data: createUser() });
    const organizer = await prisma.user.create({ data: createUser() });
    const item = await prisma.wishlistItem.create({
      data: {
        ownerId: owner.id,
        title: 'Espresso machine',
        sortOrder: 0,
        type: 'text',
      },
    });
    // The stranger holds a solo claim but shares no friendship or group with
    // the owner, so this claim is exactly what the next cleanup releases.
    await prisma.wishlistClaim.create({
      data: { wishlistItemId: item.id, claimedByUserId: stranger.id },
    });
    // A pool has already decided on the same item and is waiting behind the
    // solo claimant.
    const pool = await prisma.pool.create({
      data: {
        title: 'Espresso machine pool',
        organizerId: organizer.id,
        recipientUserId: owner.id,
      },
    });
    const idea = await prisma.giftIdea.create({
      data: {
        poolId: pool.id,
        proposedById: organizer.id,
        name: 'Espresso machine',
        wishlistItemId: item.id,
      },
    });
    await prisma.pool.update({
      where: { id: pool.id },
      data: { status: 'DECIDED', chosenIdeaId: idea.id, decidedAt: new Date() },
    });

    await cleanupWishlistClaimsForOwner(owner.id);

    const claim = await prisma.wishlistClaim.findUniqueOrThrow({
      where: { wishlistItemId: item.id },
    });
    expect(claim.poolId).toBe(pool.id);
    expect(claim.claimedByUserId).toBeNull();
  });

  it('skips a claim whose claimant regains access between the find and its transaction — TOCTOU', async () => {
    // Regression for the P2 finding: releaseSoloClaimsMatching's outer
    // findMany matched this claim (stranger, no shared access with owner),
    // but only rechecked the claim's *id* inside the per-item transaction —
    // not the access predicate itself. If the stranger and owner became
    // friends in the gap between the find and this claim's turn, the old
    // code deleted (and could transfer to a waiting pool) a claim that had
    // already become valid again. The bare `deleteMany` this replaced
    // evaluated the whole predicate atomically at deletion time; the fix
    // re-applies the full caller `where` (not just the id) inside the
    // transaction to match that.
    const owner = await prisma.user.create({ data: createUser() });
    const stranger = await prisma.user.create({ data: createUser() });
    const item = await prisma.wishlistItem.create({
      data: {
        ownerId: owner.id,
        title: 'Espresso machine',
        sortOrder: 0,
        type: 'text',
      },
    });
    const claim = await prisma.wishlistClaim.create({
      data: { wishlistItemId: item.id, claimedByUserId: stranger.id },
    });

    // Simulate a friendship being accepted concurrently with the owner's
    // wishlist-page cleanup: it lands after the outer `findMany` matched
    // this claim, but before this claim's own release transaction runs.
    const originalTransaction = prisma.$transaction.bind(prisma);
    const transactionSpy = vi
      .spyOn(prisma, '$transaction')
      .mockImplementationOnce(async (callback: any) => {
        await prisma.friendship.create({
          data: { userAId: stranger.id, userBId: owner.id },
        });
        return originalTransaction(callback);
      });

    await cleanupWishlistClaimsForOwner(owner.id);
    transactionSpy.mockRestore();

    const stillExists = await prisma.wishlistClaim.findUnique({
      where: { id: claim.id },
    });
    expect(stillExists).not.toBeNull();
  });
});
