/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn() }));

import { queueTimeZoneUpdate } from './user-time-zone.server.ts';

// The update is fire-and-forget, so tests wait for the write rather than the
// call.
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

let userId: string;
beforeEach(async () => {
  const user = await prisma.user.create({
    data: createUser(),
    select: { id: true },
  });
  userId = user.id;
});

describe('queueTimeZoneUpdate', () => {
  it('remembers the zone so a note can be scheduled while they are offline', async () => {
    queueTimeZoneUpdate({ id: userId, timeZone: null }, 'America/New_York');
    await settle();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).timeZone,
    ).toBe('America/New_York');
  });

  it('ignores a zone Intl cannot use, rather than sending every note to UTC', async () => {
    // The value comes from a client hint, so it is whatever the browser said.
    queueTimeZoneUpdate({ id: userId, timeZone: null }, 'Mars/Base');
    await settle();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).timeZone,
    ).toBeNull();
  });

  it('does nothing for a signed-out request or a missing hint', async () => {
    queueTimeZoneUpdate(null, 'America/New_York');
    queueTimeZoneUpdate({ id: userId, timeZone: null }, undefined);
    await settle();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).timeZone,
    ).toBeNull();
  });

  it('follows someone who has moved', async () => {
    await prisma.user.update({
      where: { id: userId },
      data: { timeZone: 'Europe/London' },
    });
    queueTimeZoneUpdate(
      { id: userId, timeZone: 'Europe/London' },
      'America/New_York',
    );
    await settle();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).timeZone,
    ).toBe('America/New_York');
  });

  it('issues no UPDATE when the zone has not changed', async () => {
    // A zero-row UPDATE still takes SQLite's single write lock, so a no-op
    // write on every page load timed out behind other writers
    // (GIFTPOOL-UI-3A). Only the absence of the statement proves the lock
    // is never requested.
    await prisma.user.update({
      where: { id: userId },
      data: { timeZone: 'Europe/London' },
    });
    const updates: Array<string> = [];
    prisma.$on('query', (e) => {
      if (/^\s*UPDATE/i.test(e.query)) updates.push(e.query);
    });
    queueTimeZoneUpdate(
      { id: userId, timeZone: 'Europe/London' },
      'Europe/London',
    );
    await settle();
    expect(updates).toEqual([]);
  });
});
