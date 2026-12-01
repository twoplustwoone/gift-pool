/**
 * @vitest-environment node
 */
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { type Announcement } from './announcement-registry.server.ts';

// Two devices sending different first interactions at once (one dismisses,
// the other clicks the link) both find no row to update, and only one insert
// can win. The loser must still record its own interaction on the winner's
// row. A real database can't interleave those statements on demand, so this
// file scripts the sequence against stubs.
const updateMany = vi.fn();
const create = vi.fn();

vi.mock('#app/utils/db.server.ts', () => ({
  prisma: { announcementView: { updateMany, create } },
}));
const queueLogEvent = vi.fn();
vi.mock('./analytics.server.ts', () => ({ queueLogEvent }));

const { recordAnnouncementInteraction } =
  await import('./announcements.server.ts');

const announcement: Announcement = {
  id: 'newer',
  changelogId: 'newer',
  placement: 'own-wishlist',
  publishedAt: '2026-12-01',
  expiresAt: '2027-03-01',
  title: 'Newer',
  body: 'Newer body',
};

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });

describe('recordAnnouncementInteraction under a concurrent first interaction', () => {
  it('records a click on the row a concurrent dismiss just created', async () => {
    updateMany
      .mockResolvedValueOnce({ count: 0 }) // no row yet
      .mockResolvedValueOnce({ count: 1 }); // the dismiss's row, no click yet
    create.mockRejectedValueOnce(uniqueViolation());

    expect(
      await recordAnnouncementInteraction({
        userId: 'u1',
        announcementId: 'newer',
        interaction: 'cta_clicked',
        announcements: [announcement],
      }),
    ).toEqual({ ok: true, recorded: true });
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(queueLogEvent.mock.calls.map(([input]) => input.name)).toEqual([
      'announcement_cta_clicked',
    ]);
  });

  it('records nothing when the same interaction is already there', async () => {
    updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 0 });
    create.mockRejectedValueOnce(uniqueViolation());

    expect(
      await recordAnnouncementInteraction({
        userId: 'u1',
        announcementId: 'newer',
        interaction: 'dismissed',
        announcements: [announcement],
      }),
    ).toEqual({ ok: true, recorded: false });
    expect(queueLogEvent).not.toHaveBeenCalled();
  });
});
