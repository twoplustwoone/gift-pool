/**
 * @vitest-environment node
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Announcement } from './announcement-registry.server.ts';

// getActiveAnnouncement runs in the loader of every page that hosts an
// announcement slot, on every load. Result tests can't see what it costs, so
// this file counts Prisma calls against stubs: nothing at all when no
// announcement is live (the normal state between launches), and a fixed two
// reads, never a transaction, when one is.
const calls: string[] = [];

vi.mock('#app/utils/db.server.ts', () => ({
  prisma: {
    $transaction: () => {
      throw new Error('getActiveAnnouncement must not open a transaction.');
    },
    user: {
      findUnique: () => {
        calls.push('user.findUnique');
        return Promise.resolve({ createdAt: new Date('2026-01-01') });
      },
    },
    announcementView: {
      findMany: () => {
        calls.push('announcementView.findMany');
        return Promise.resolve([]);
      },
    },
  },
}));
vi.mock('./analytics.server.ts', () => ({ queueLogEvent: vi.fn() }));

const { getActiveAnnouncement } = await import('./announcements.server.ts');

const announcement = (id: string, publishedAt: string): Announcement => ({
  id,
  changelogId: id,
  placement: 'own-wishlist',
  publishedAt,
  expiresAt: '2027-03-01',
  title: id,
  body: id,
});

beforeEach(() => {
  calls.length = 0;
});

describe('getActiveAnnouncement query cost', () => {
  it('makes no queries when nothing is live', async () => {
    await getActiveAnnouncement({
      userId: 'u1',
      placement: 'own-wishlist',
      now: new Date('2026-06-01T00:00:00Z'),
      announcements: [announcement('a', '2026-12-01')],
    });
    expect(calls).toEqual([]);
  });

  it('makes no queries with an empty registry', async () => {
    await getActiveAnnouncement({
      userId: 'u1',
      placement: 'own-wishlist',
      announcements: [],
    });
    expect(calls).toEqual([]);
  });

  it('makes two reads however many announcements are live', async () => {
    await getActiveAnnouncement({
      userId: 'u1',
      placement: 'own-wishlist',
      now: new Date('2026-12-15T00:00:00Z'),
      announcements: [
        announcement('a', '2026-11-01'),
        announcement('b', '2026-11-15'),
        announcement('c', '2026-12-01'),
      ],
    });
    expect(calls.sort()).toEqual([
      'announcementView.findMany',
      'user.findUnique',
    ]);
  });
});
