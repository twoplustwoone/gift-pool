import { describe, expect, it, vi } from 'vitest';
import { prisma } from '#app/utils/db.server.ts';
import { createUser } from '#tests/db-utils.ts';
import { type Announcement } from './announcement-registry.server.ts';
import {
  getActiveAnnouncement,
  recordAnnouncementInteraction,
} from './announcements.server.ts';

const queueLogEvent = vi.hoisted(() => vi.fn());
// The vitest config's restoreMocks clears its calls before every test.
vi.mock('./analytics.server.ts', () => ({ queueLogEvent }));

const older: Announcement = {
  id: 'older',
  changelogId: 'older',
  placement: 'own-wishlist',
  publishedAt: '2026-11-01',
  expiresAt: '2027-01-30',
  title: 'Older',
  body: 'Older body',
};

const newer: Announcement = {
  id: 'newer',
  changelogId: 'newer',
  placement: 'own-wishlist',
  publishedAt: '2026-12-01',
  expiresAt: '2027-03-01',
  title: 'Newer',
  body: 'Newer body',
  cta: { label: 'Try it', to: '/wishlist' },
};

const now = new Date('2026-12-15T12:00:00Z');

async function userCreatedAt(createdAt: string) {
  return prisma.user.create({
    data: { ...createUser(), createdAt: new Date(createdAt) },
  });
}

function active(userId: string, announcements: Announcement[], at: Date = now) {
  return getActiveAnnouncement({
    userId,
    placement: 'own-wishlist',
    now: at,
    announcements,
  });
}

describe('getActiveAnnouncement', () => {
  it('returns the newest live announcement, ready for a loader', async () => {
    const user = await userCreatedAt('2026-01-01');
    expect(await active(user.id, [older, newer])).toEqual({
      id: 'newer',
      title: 'Newer',
      body: 'Newer body',
      cta: { label: 'Try it', to: '/wishlist' },
    });
  });

  it('shows the next one once the newest has been seen', async () => {
    const user = await userCreatedAt('2026-01-01');
    await recordAnnouncementInteraction({
      userId: user.id,
      announcementId: 'newer',
      interaction: 'seen',
      now,
      announcements: [older, newer],
    });
    expect((await active(user.id, [older, newer]))?.id).toBe('older');
  });

  it('never shows an announcement to an account created after it was published', async () => {
    const user = await userCreatedAt('2026-12-01T00:00:00Z');
    expect(await active(user.id, [newer])).toBeNull();
  });

  it('shows nothing before publishedAt or from expiresAt on', async () => {
    const user = await userCreatedAt('2026-01-01');
    expect(
      await active(user.id, [newer], new Date('2026-11-30T23:59:59Z')),
    ).toBeNull();
    expect(
      await active(user.id, [newer], new Date('2027-03-01T00:00:00Z')),
    ).toBeNull();
  });

  it('only returns announcements for the requested placement', async () => {
    const user = await userCreatedAt('2026-01-01');
    const elsewhere = {
      ...newer,
      placement: 'somewhere-else',
    } as unknown as Announcement;
    expect(await active(user.id, [elsewhere])).toBeNull();
  });

  it('skips an announcement whose audience excludes the user', async () => {
    const user = await userCreatedAt('2026-01-01');
    const audience = vi.fn(async () => false);
    expect((await active(user.id, [older, { ...newer, audience }]))?.id).toBe(
      'older',
    );
    expect(audience).toHaveBeenCalledWith({ userId: user.id, now });
  });

  it('skips an announcement the user has already acted on', async () => {
    const user = await userCreatedAt('2026-01-01');
    const retireWhen = vi.fn(async () => true);
    expect(await active(user.id, [{ ...newer, retireWhen }])).toBeNull();
  });

  it('stops running predicates once one announcement qualifies', async () => {
    const user = await userCreatedAt('2026-01-01');
    const olderAudience = vi.fn(async () => true);
    await active(user.id, [{ ...older, audience: olderAudience }, newer]);
    expect(olderAudience).not.toHaveBeenCalled();
  });

  it('returns null for an unknown user', async () => {
    expect(await active('no-such-user', [newer])).toBeNull();
  });
});

describe('recordAnnouncementInteraction', () => {
  function record(
    userId: string,
    interaction: 'seen' | 'dismissed' | 'cta_clicked',
    announcementId = 'newer',
  ) {
    return recordAnnouncementInteraction({
      userId,
      announcementId,
      interaction,
      now,
      announcements: [newer],
    });
  }

  function loggedNames() {
    return queueLogEvent.mock.calls.map(([input]) => input.name);
  }

  it('records a view once and logs it once', async () => {
    const user = await userCreatedAt('2026-01-01');
    expect(await record(user.id, 'seen')).toEqual({ ok: true, recorded: true });
    expect(await record(user.id, 'seen')).toEqual({
      ok: true,
      recorded: false,
    });
    expect(queueLogEvent).toHaveBeenCalledTimes(1);
    expect(queueLogEvent).toHaveBeenCalledWith({
      name: 'announcement_viewed',
      userId: user.id,
      source: 'server',
      properties: { announcementId: 'newer' },
    });
  });

  it('adds a dismissal to an existing view', async () => {
    const user = await userCreatedAt('2026-01-01');
    await record(user.id, 'seen');
    expect(await record(user.id, 'dismissed')).toEqual({
      ok: true,
      recorded: true,
    });
    expect(await record(user.id, 'dismissed')).toEqual({
      ok: true,
      recorded: false,
    });
    const row = await prisma.announcementView.findUniqueOrThrow({
      where: {
        userId_announcementId: { userId: user.id, announcementId: 'newer' },
      },
    });
    expect(row.dismissedAt).toEqual(now);
    expect(row.ctaClickedAt).toBeNull();
    expect(loggedNames()).toEqual([
      'announcement_viewed',
      'announcement_dismissed',
    ]);
  });

  it('treats a click with no reported view as the first view', async () => {
    const user = await userCreatedAt('2026-01-01');
    await record(user.id, 'cta_clicked');
    expect(loggedNames()).toEqual([
      'announcement_viewed',
      'announcement_cta_clicked',
    ]);
    expect(await active(user.id, [newer])).toBeNull();
  });

  it('refuses ids that are not in the registry', async () => {
    const user = await userCreatedAt('2026-01-01');
    expect(await record(user.id, 'seen', 'made-up')).toEqual({ ok: false });
    expect(await prisma.announcementView.count()).toBe(0);
    expect(queueLogEvent).not.toHaveBeenCalled();
  });
});
