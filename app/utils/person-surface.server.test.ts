/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import {
  loadPostOccasion,
  recordWishlistClaimOutcome,
} from './person-surface.server.ts';
import {
  ITEM_TRANSITION_GRACE_MS,
  finalizeItemTransition,
  markItemNotWanted,
  markItemReceived,
} from './wishlist-item-lifecycle.server.ts';

vi.mock('#app/utils/analytics.server.ts', () => ({
  queueLogEvent: vi.fn(() => ({ eventId: 'evt-1' })),
}));

const now = new Date();
const birthdayToday = new Date(Date.UTC(1990, now.getMonth(), now.getDate()));

async function claimEndedBy(
  ownerAction: typeof markItemReceived | typeof markItemNotWanted,
) {
  const [owner, giver] = await Promise.all([
    prisma.user.create({ data: { ...createUser(), birthday: birthdayToday } }),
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
  await prisma.wishlistClaim.create({
    data: { wishlistItemId: item.id, claimedByUserId: giver.id },
  });
  const ended = await ownerAction(owner.id, item.id);
  if (!ended.ok || !ended.transitionId) throw new Error('owner action refused');
  await finalizeItemTransition(
    ended.transitionId,
    new Date(Date.now() + ITEM_TRANSITION_GRACE_MS + 1000),
  );
  const record = await prisma.wishlistClaimRecord.findFirstOrThrow({
    where: { wishlistItemId: item.id },
  });
  return { owner, giver, item, record };
}

describe('the post-occasion "did it land" prompt', () => {
  it('still asks about a claim that ended because the owner already had the gift, and stops once answered', async () => {
    const { owner, giver, item, record } = await claimEndedBy(markItemReceived);
    expect(
      await prisma.wishlistClaim.findUnique({
        where: { wishlistItemId: item.id },
      }),
    ).toBeNull();

    const prompt = await loadPostOccasion(giver.id, owner.id, birthdayToday);
    expect(prompt?.gift).toEqual({
      kind: 'wishlist',
      id: item.id,
      name: 'Casserole pot',
    });

    await recordWishlistClaimOutcome({
      userId: giver.id,
      wishlistItemId: item.id,
      feedback: 'LOVED',
    });
    expect(
      (
        await prisma.wishlistClaimRecord.findUniqueOrThrow({
          where: { id: record.id },
        })
      ).outcomeFeedback,
    ).toBe('LOVED');
    expect(
      await loadPostOccasion(giver.id, owner.id, birthdayToday),
    ).toBeNull();
  });

  it('does not ask a claimant who said the gift was not from them', async () => {
    const { owner, giver, item, record } = await claimEndedBy(markItemReceived);
    await prisma.wishlistClaimRecord.update({
      where: { id: record.id },
      data: { giverConfirmed: 'NO' },
    });

    expect(
      await loadPostOccasion(giver.id, owner.id, birthdayToday),
    ).toBeNull();
    await expect(
      recordWishlistClaimOutcome({
        userId: giver.id,
        wishlistItemId: item.id,
        feedback: 'LOVED',
      }),
    ).rejects.toMatchObject({ init: { status: 404 } });
  });

  it('does not ask about an item the owner stopped wanting', async () => {
    const { owner, giver } = await claimEndedBy(markItemNotWanted);

    expect(
      await loadPostOccasion(giver.id, owner.id, birthdayToday),
    ).toBeNull();
  });

  it('does not tie a gift the owner had long before the occasion to it', async () => {
    const { owner, giver, record } = await claimEndedBy(markItemReceived);
    await prisma.wishlistClaimRecord.update({
      where: { id: record.id },
      data: { endedAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000) },
    });

    expect(
      await loadPostOccasion(giver.id, owner.id, birthdayToday),
    ).toBeNull();
  });

  it('only lets the claimant answer for their own ended claim', async () => {
    const { item } = await claimEndedBy(markItemReceived);
    const stranger = await prisma.user.create({ data: createUser() });

    await expect(
      recordWishlistClaimOutcome({
        userId: stranger.id,
        wishlistItemId: item.id,
        feedback: 'OKAY',
      }),
    ).rejects.toMatchObject({ init: { status: 404 } });
  });
});
