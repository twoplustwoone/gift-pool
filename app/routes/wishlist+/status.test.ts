/**
 * @vitest-environment node
 */
import { type AppLoadContext } from 'react-router';
import { expect, test } from 'vitest';
import { getSessionExpirationDate } from '#app/utils/auth.server.ts';
import { prisma } from '#app/utils/db.server.ts';
import { createPassword, createUser } from '#tests/db-utils.ts';
import {
  getRouteResultData,
  getRouteResultStatus,
  toActionArgs,
} from '#tests/route-module-test-utils.ts';
import { getSessionCookieHeader } from '#tests/utils.ts';

import { action } from './status.ts';

const context = {
  cspNonce: undefined,
  serverBuild: undefined,
} as unknown as AppLoadContext;

const ensureUserRole = () =>
  prisma.role.upsert({
    where: { name: 'user' },
    update: {},
    create: { name: 'user' },
  });

async function createUserWithSession() {
  await ensureUserRole();

  const user = await prisma.user.create({
    data: {
      ...createUser(),
      password: { create: createPassword() },
      roles: { connect: { name: 'user' } },
    },
  });

  const session = await prisma.session.create({
    select: { id: true },
    data: { userId: user.id, expirationDate: getSessionExpirationDate() },
  });

  const cookie = await getSessionCookieHeader(session);
  return { user, cookie };
}

function createWishlistItem({ ownerId }: { ownerId: string }) {
  return prisma.wishlistItem.create({
    data: {
      ownerId,
      sortOrder: 0,
      title: 'Espresso machine',
      type: 'text',
    },
  });
}

function invoke({
  cookie,
  form,
}: {
  cookie: string;
  form: Record<string, string>;
}) {
  return action(
    toActionArgs({
      context,
      params: {},
      request: new Request('https://www.giftpool.app/wishlist/status', {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(form),
      }),
    }),
  );
}

const change = (cookie: string, wishlistItemId: string, change: string) =>
  invoke({
    cookie,
    form: { intent: 'change-wishlist-item', wishlistItemId, change },
  });

const itemStatus = async (id: string) =>
  (
    await prisma.wishlistItem.findUniqueOrThrow({
      where: { id },
      select: { status: true },
    })
  ).status;

test('each owner choice moves the item, and undo puts it back where it was', async () => {
  const { user: owner, cookie } = await createUserWithSession();
  const item = await createWishlistItem({ ownerId: owner.id });

  for (const [choice, status] of [
    ['RECEIVED', 'ARCHIVED'],
    ['RESTORED', 'ACTIVE'],
    ['NOT_WANTED', 'REMOVED'],
    ['RESTORED', 'ACTIVE'],
  ] as const) {
    const response = await change(cookie, item.id, choice);
    expect(getRouteResultStatus(response)).toBe(200);
    await expect(getRouteResultData(response)).resolves.toMatchObject({
      ok: true,
      status,
    });
    expect(await itemStatus(item.id)).toBe(status);
  }
});

test('answers the same for a claimed item and leaves the claim to the sweep', async () => {
  const { user: owner, cookie } = await createUserWithSession();
  const { user: claimant } = await createUserWithSession();
  const claimed = await createWishlistItem({ ownerId: owner.id });
  const unclaimed = await createWishlistItem({ ownerId: owner.id });
  await prisma.wishlistClaim.create({
    data: { wishlistItemId: claimed.id, claimedByUserId: claimant.id },
  });

  const answers = await Promise.all(
    [claimed, unclaimed].map(async (item) => {
      const response = await change(cookie, item.id, 'NOT_WANTED');
      return {
        status: getRouteResultStatus(response),
        body: await getRouteResultData(response),
      };
    }),
  );

  expect(answers[0]).toEqual(answers[1]);
  await expect(
    prisma.wishlistClaim.findUnique({ where: { wishlistItemId: claimed.id } }),
  ).resolves.toMatchObject({ claimedByUserId: claimant.id });
});

test('refuses someone else’s item the same way as a missing one', async () => {
  const { user: owner } = await createUserWithSession();
  const { cookie: strangerCookie } = await createUserWithSession();
  const item = await createWishlistItem({ ownerId: owner.id });

  const response = await change(strangerCookie, item.id, 'NOT_WANTED');

  expect(getRouteResultStatus(response)).toBe(404);
  expect(await itemStatus(item.id)).toBe('ACTIVE');
});

test('rejects an unknown change', async () => {
  const { user: owner, cookie } = await createUserWithSession();
  const item = await createWishlistItem({ ownerId: owner.id });

  const response = await change(cookie, item.id, 'UNDO');

  expect(getRouteResultStatus(response)).toBe(400);
  expect(await itemStatus(item.id)).toBe('ACTIVE');
});
