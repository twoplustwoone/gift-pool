/**
 * Feature announcements: which one (if any) a user should see in a placement,
 * and recording what they did with it. Routes call only this module.
 *
 * Retirement is the AnnouncementView row. Once a user has been shown an
 * announcement it never comes back, on any device; dismissing it or clicking
 * its link only adds detail to the same row.
 */
import { Prisma } from '@prisma/client';
import { queueLogEvent } from './analytics.server.ts';
import {
  ANNOUNCEMENTS,
  parseAnnouncementDate,
  type Announcement,
  type AnnouncementPlacement,
} from './announcement-registry.server.ts';
import { prisma } from './db.server.ts';

/** What a loader hands to the page. Serializable; no predicates. */
export type ActiveAnnouncement = {
  id: string;
  title: string;
  body: string;
  cta: { label: string; to: string } | null;
};

export type AnnouncementInteraction = 'seen' | 'dismissed' | 'cta_clicked';

function isLive(announcement: Announcement, now: Date) {
  const publishedAt = parseAnnouncementDate(announcement.publishedAt);
  const expiresAt = parseAnnouncementDate(announcement.expiresAt);
  if (!publishedAt || !expiresAt) return false;
  return publishedAt <= now && now < expiresAt;
}

function toActive(announcement: Announcement): ActiveAnnouncement {
  return {
    id: announcement.id,
    title: announcement.title,
    body: announcement.body,
    cta: announcement.cta ?? null,
  };
}

/**
 * The announcement to show this user in `placement`, or null.
 *
 * Costs nothing when no announcement is live for the placement. Otherwise one
 * user read and one AnnouncementView read, then each candidate's predicates,
 * newest first, stopping at the first that qualifies.
 */
export async function getActiveAnnouncement({
  userId,
  placement,
  now = new Date(),
  announcements = ANNOUNCEMENTS,
}: {
  userId: string;
  placement: AnnouncementPlacement;
  now?: Date;
  announcements?: readonly Announcement[];
}): Promise<ActiveAnnouncement | null> {
  const live = announcements
    .filter((a) => a.placement === placement && isLive(a, now))
    // Newest first; the registry order breaks ties.
    .map((announcement, index) => ({ announcement, index }))
    .sort(
      (a, b) =>
        b.announcement.publishedAt.localeCompare(a.announcement.publishedAt) ||
        a.index - b.index,
    )
    .map(({ announcement }) => announcement);
  if (live.length === 0) return null;

  const [user, views] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { createdAt: true },
    }),
    prisma.announcementView.findMany({
      where: { userId, announcementId: { in: live.map((a) => a.id) } },
      select: { announcementId: true },
    }),
  ]);
  if (!user) return null;

  const viewed = new Set(views.map((v) => v.announcementId));
  const context = { userId, now };
  for (const announcement of live) {
    if (viewed.has(announcement.id)) continue;
    // Brand-new accounts learn features from the product itself.
    const publishedAt = parseAnnouncementDate(announcement.publishedAt)!;
    if (user.createdAt >= publishedAt) continue;
    if (announcement.audience && !(await announcement.audience(context))) {
      continue;
    }
    if (announcement.retireWhen && (await announcement.retireWhen(context))) {
      continue;
    }
    return toActive(announcement);
  }
  return null;
}

const INTERACTION_EVENT = {
  seen: 'announcement_viewed',
  dismissed: 'announcement_dismissed',
  cta_clicked: 'announcement_cta_clicked',
} as const;

const INTERACTION_FIELD = {
  dismissed: 'dismissedAt',
  cta_clicked: 'ctaClickedAt',
} as const;

function isUniqueConstraintError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

/** Creates the view row. False when it already existed. */
async function createView(
  userId: string,
  announcementId: string,
  data: { seenAt: Date; dismissedAt?: Date; ctaClickedAt?: Date },
) {
  try {
    await prisma.announcementView.create({
      data: { userId, announcementId, ...data },
    });
    return true;
  } catch (error) {
    if (isUniqueConstraintError(error)) return false;
    throw error;
  }
}

/**
 * Records that the user saw, dismissed, or followed an announcement.
 * Idempotent: repeating an interaction changes nothing and logs nothing.
 * A dismiss or click with no earlier "seen" still retires the announcement,
 * because the page may have failed to report the view.
 */
export async function recordAnnouncementInteraction({
  userId,
  announcementId,
  interaction,
  now = new Date(),
  announcements = ANNOUNCEMENTS,
}: {
  userId: string;
  announcementId: string;
  interaction: AnnouncementInteraction;
  now?: Date;
  announcements?: readonly Announcement[];
}): Promise<{ ok: true; recorded: boolean } | { ok: false }> {
  // Only ids in the registry. Rows for made-up ids would be harmless but
  // pointless, and they'd pollute the analytics.
  if (!announcements.some((a) => a.id === announcementId)) {
    return { ok: false };
  }

  let createdRow: boolean;
  let recorded: boolean;
  if (interaction === 'seen') {
    createdRow = await createView(userId, announcementId, { seenAt: now });
    recorded = createdRow;
  } else {
    // Update first: the usual case is a row the "seen" report already made,
    // and trying the insert first would log a unique-constraint error from
    // Prisma on every ordinary dismiss.
    const field = INTERACTION_FIELD[interaction];
    const { count } = await prisma.announcementView.updateMany({
      where: { userId, announcementId, [field]: null },
      data: { [field]: now },
    });
    if (count > 0) {
      createdRow = false;
      recorded = true;
    } else {
      // No row yet, or this interaction is already recorded. The insert
      // tells the two apart.
      createdRow = await createView(userId, announcementId, {
        seenAt: now,
        [field]: now,
      });
      recorded = createdRow;
      if (!createdRow) {
        // A different first interaction from another device may have made
        // the row between our update and our insert (a dismiss racing a
        // click). That row lacks this field, so try the update once more.
        const retry = await prisma.announcementView.updateMany({
          where: { userId, announcementId, [field]: null },
          data: { [field]: now },
        });
        recorded = retry.count > 0;
      }
    }
  }

  // A dismiss or click that created the row is also the first view, so the
  // viewed → dismissed funnel still adds up.
  if (createdRow && interaction !== 'seen') {
    logInteraction(userId, announcementId, 'seen');
  }
  if (recorded) {
    logInteraction(userId, announcementId, interaction);
  }
  return { ok: true, recorded };
}

function logInteraction(
  userId: string,
  announcementId: string,
  interaction: AnnouncementInteraction,
) {
  queueLogEvent({
    name: INTERACTION_EVENT[interaction],
    userId,
    source: 'server',
    properties: { announcementId },
  });
}
