import { describe, expect, it } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import {
  ANNOUNCEMENT_EXPIRY_GRACE_DAYS,
  ANNOUNCEMENT_MAX_WINDOW_DAYS,
  ANNOUNCEMENTS,
  findAnnouncementRegistryProblems,
  parseAnnouncementDate,
  type Announcement,
} from './announcement-registry.server.ts';
import { CHANGELOG_ENTRIES, type ChangelogEntry } from './changelog.ts';

const entry: ChangelogEntry = {
  id: 'repeatable-items',
  date: '2026-11-19',
  title: 'Multiples welcome',
  body: 'Body',
};

const announcement: Announcement = {
  id: 'repeatable-items',
  changelogId: 'repeatable-items',
  placement: 'own-wishlist',
  publishedAt: '2026-12-01',
  expiresAt: '2027-03-01',
  title: 'Multiples welcome',
  body: 'Body',
};

const duringWindow = new Date('2027-01-15T12:00:00Z');

function problems(
  announcements: Announcement[],
  { changelog = [entry], now = duringWindow } = {},
) {
  return findAnnouncementRegistryProblems({ announcements, changelog, now });
}

describe('the real registry', () => {
  // This is the test that forces expired announcements out of the code. When
  // it fails on an expiry, delete that announcement; keep its changelog entry.
  it('has no problems today', () => {
    expect(
      findAnnouncementRegistryProblems({
        announcements: ANNOUNCEMENTS,
        changelog: CHANGELOG_ENTRIES,
        now: new Date(),
      }),
    ).toEqual([]);
  });

  it('lists the changelog newest first', () => {
    const dates = CHANGELOG_ENTRIES.map((e) => e.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });
});

describe('findAnnouncementRegistryProblems', () => {
  it('accepts a well-formed announcement inside its window', () => {
    expect(problems([announcement])).toEqual([]);
  });

  it('still accepts an expired announcement within the grace period', () => {
    const now = new Date('2027-03-01T00:00:00Z');
    now.setUTCDate(now.getUTCDate() + ANNOUNCEMENT_EXPIRY_GRACE_DAYS);
    expect(problems([announcement], { now })).toEqual([]);
  });

  it('fails once an announcement is past expiry plus the grace period', () => {
    const now = new Date('2027-03-01T00:00:00Z');
    now.setUTCDate(now.getUTCDate() + ANNOUNCEMENT_EXPIRY_GRACE_DAYS + 1);
    expect(problems([announcement], { now })).toEqual([
      'Announcement "repeatable-items" expired on 2027-03-01. Delete it from announcement-registry.server.ts (its changelog entry stays).',
    ]);
  });

  it('rejects a window longer than the limit', () => {
    expect(problems([{ ...announcement, expiresAt: '2027-04-01' }])).toEqual([
      `Announcement "repeatable-items" runs 121 days. The limit is ${ANNOUNCEMENT_MAX_WINDOW_DAYS}.`,
    ]);
  });

  it('rejects an expiry on or before the publish date', () => {
    expect(
      problems([{ ...announcement, expiresAt: '2026-12-01' }], {
        now: new Date('2026-11-01T00:00:00Z'),
      }),
    ).toEqual([
      'Announcement "repeatable-items" expires before it is published.',
    ]);
  });

  it('rejects dates that are not real YYYY-MM-DD dates', () => {
    expect(problems([{ ...announcement, publishedAt: '2026-02-30' }])).toEqual([
      'Announcement "repeatable-items" has publishedAt "2026-02-30", which is not a YYYY-MM-DD date.',
    ]);
  });

  it('rejects duplicate ids and a missing changelog entry', () => {
    expect(
      problems([announcement, { ...announcement, changelogId: 'nope' }]),
    ).toEqual([
      'Announcement id "repeatable-items" is used more than once.',
      'Announcement "repeatable-items" points at changelog entry "nope", which does not exist.',
    ]);
  });

  it('rejects non-kebab-case ids', () => {
    expect(problems([{ ...announcement, id: 'Repeatable_Items' }])).toEqual([
      'Announcement "Repeatable_Items" needs a kebab-case id.',
    ]);
  });

  it('checks changelog entries too', () => {
    expect(
      problems([], {
        changelog: [entry, { ...entry, date: 'Nov 19' }],
      }),
    ).toEqual([
      'Changelog id "repeatable-items" is used more than once.',
      'Changelog entry "repeatable-items" has date "Nov 19", which is not a YYYY-MM-DD date.',
    ]);
  });
});

describe('parseAnnouncementDate', () => {
  it('reads a date as UTC midnight', () => {
    expect(parseAnnouncementDate('2026-12-01')?.toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('returns null for anything else', () => {
    expect(parseAnnouncementDate('2026-12-1')).toBeNull();
    expect(parseAnnouncementDate('2026-13-01')).toBeNull();
    expect(parseAnnouncementDate('')).toBeNull();
  });
});

describe('the wishlist announcements', () => {
  const byId = (id: string) => ANNOUNCEMENTS.find((a) => a.id === id)!;
  const now = new Date('2026-12-15T12:00:00Z');

  async function owner() {
    return prisma.user.create({ data: createUser() });
  }

  async function item(
    ownerId: string,
    data: { status?: string; repeatable?: boolean } = {},
  ) {
    return prisma.wishlistItem.create({
      data: { ownerId, title: 'Socks', type: 'text', sortOrder: 0, ...data },
    });
  }

  it.each(['item-received-not-wanted', 'repeatable-items'])(
    '%s is only for owners with something on their wishlist',
    async (id) => {
      const audience = byId(id).audience!;
      const user = await owner();
      expect(await audience({ userId: user.id, now })).toBe(false);
      await item(user.id, { status: 'ARCHIVED' });
      expect(await audience({ userId: user.id, now })).toBe(false);
      await item(user.id);
      expect(await audience({ userId: user.id, now })).toBe(true);
    },
  );

  it('retires "say why" once the owner has taken an item off with a reason', async () => {
    const retireWhen = byId('item-received-not-wanted').retireWhen!;
    const user = await owner();
    const socks = await item(user.id);
    expect(await retireWhen({ userId: user.id, now })).toBe(false);

    await prisma.wishlistItemTransition.create({
      data: {
        wishlistItemId: socks.id,
        kind: 'RESTORED',
        fromStatus: 'ARCHIVED',
      },
    });
    expect(await retireWhen({ userId: user.id, now })).toBe(false);

    await prisma.wishlistItemTransition.create({
      data: {
        wishlistItemId: socks.id,
        kind: 'NOT_WANTED',
        fromStatus: 'ACTIVE',
      },
    });
    expect(await retireWhen({ userId: user.id, now })).toBe(true);
  });

  it('stays retired after the removed item is hard-deleted', async () => {
    // A removed item nothing refers to is deleted outright after the undo
    // window, taking its transitions with it. The sweep's analytics event
    // under the owner outlives both.
    const retireWhen = byId('item-received-not-wanted').retireWhen!;
    const user = await owner();
    await prisma.analyticsEvent.create({
      data: {
        eventId: `test-${user.id}`,
        name: 'wishlist_item_not_wanted',
        userId: user.id,
        source: 'server',
      },
    });
    expect(await retireWhen({ userId: user.id, now })).toBe(true);
  });

  it("ignores someone else's removals", async () => {
    const retireWhen = byId('item-received-not-wanted').retireWhen!;
    const [user, other] = await Promise.all([owner(), owner()]);
    const theirs = await item(other.id);
    await prisma.wishlistItemTransition.create({
      data: {
        wishlistItemId: theirs.id,
        kind: 'RECEIVED',
        fromStatus: 'ACTIVE',
      },
    });
    expect(await retireWhen({ userId: user.id, now })).toBe(false);
  });

  it('retires "multiples welcome" once the owner has a repeatable item', async () => {
    const retireWhen = byId('repeatable-items').retireWhen!;
    const user = await owner();
    await item(user.id);
    expect(await retireWhen({ userId: user.id, now })).toBe(false);
    await item(user.id, { repeatable: true });
    expect(await retireWhen({ userId: user.id, now })).toBe(true);
  });
});
