/**
 * Temporary in-app hints that tell existing users about a new feature.
 *
 * Every announcement is shown at most once per user, only to accounts created
 * before it was published, only while it is live, and never after the user
 * has used the feature (`retireWhen`). Each one carries a hard expiry, and
 * `findAnnouncementRegistryProblems` fails the test suite once an entry is
 * more than ANNOUNCEMENT_EXPIRY_GRACE_DAYS past it, so expired announcements
 * get deleted rather than left inert.
 *
 * Removing an announcement means deleting its entry here. Routes host a slot
 * per placement that renders nothing when no announcement is active, so no
 * route code changes. The permanent record stays in `changelog.ts`.
 *
 * Read only through `announcements.server.ts`.
 */
import { type ChangelogEntry } from './changelog.ts';

export const ANNOUNCEMENT_PLACEMENTS = ['own-wishlist'] as const;
export type AnnouncementPlacement = (typeof ANNOUNCEMENT_PLACEMENTS)[number];

/** Typical publish-to-expiry window. Guidance, not enforced. */
export const ANNOUNCEMENT_DEFAULT_WINDOW_DAYS = 90;
/** Longest allowed publish-to-expiry window. Enforced by the registry test. */
export const ANNOUNCEMENT_MAX_WINDOW_DAYS = 120;
/** How long an expired entry may stay before the registry test fails. */
export const ANNOUNCEMENT_EXPIRY_GRACE_DAYS = 14;

export type AnnouncementContext = { userId: string; now: Date };

/**
 * Runs only for a user who is otherwise eligible, newest announcement first,
 * and stops at the first one that shows. Keep it to one cheap, indexed query.
 */
export type AnnouncementPredicate = (
  context: AnnouncementContext,
) => Promise<boolean>;

export type Announcement = {
  /** Stable kebab-case id, stored in AnnouncementView. Never reuse one. */
  id: string;
  /** The permanent entry this announces. */
  changelogId: string;
  placement: AnnouncementPlacement;
  /**
   * `YYYY-MM-DD`, read as UTC midnight. The announcement goes live then, and
   * only accounts created before it are eligible. Use the date it goes live,
   * not the date the feature shipped.
   */
  publishedAt: string;
  /** `YYYY-MM-DD`, read as UTC midnight. Not shown from then on. */
  expiresAt: string;
  title: string;
  body: string;
  cta?: { label: string; to: string };
  /** Who it is for. Omit to mean every eligible account. */
  audience?: AnnouncementPredicate;
  /** True once the user has used the feature, so telling them is pointless. */
  retireWhen?: AnnouncementPredicate;
};

export const ANNOUNCEMENTS: readonly Announcement[] = [];

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Parses a registry date as UTC midnight, or null when it is not a real date. */
export function parseAnnouncementDate(value: string): Date | null {
  if (!DATE_PATTERN.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return null;
  // Reject dates JavaScript rolls over, like 2026-02-30.
  return date.toISOString().slice(0, 10) === value ? date : null;
}

/**
 * Everything wrong with the registry, as readable sentences. Empty means
 * healthy. The test suite runs this against the real registry on every CI
 * run, which is what forces expired announcements out of the code.
 */
export function findAnnouncementRegistryProblems({
  announcements,
  changelog,
  now,
}: {
  announcements: readonly Announcement[];
  changelog: readonly ChangelogEntry[];
  now: Date;
}): string[] {
  const problems: string[] = [];

  const changelogIds = new Set<string>();
  for (const entry of changelog) {
    if (!ID_PATTERN.test(entry.id)) {
      problems.push(`Changelog entry "${entry.id}" needs a kebab-case id.`);
    }
    if (changelogIds.has(entry.id)) {
      problems.push(`Changelog id "${entry.id}" is used more than once.`);
    }
    changelogIds.add(entry.id);
    if (!parseAnnouncementDate(entry.date)) {
      problems.push(
        `Changelog entry "${entry.id}" has date "${entry.date}", which is not a YYYY-MM-DD date.`,
      );
    }
  }

  const announcementIds = new Set<string>();
  for (const announcement of announcements) {
    const { id } = announcement;
    if (!ID_PATTERN.test(id)) {
      problems.push(`Announcement "${id}" needs a kebab-case id.`);
    }
    if (announcementIds.has(id)) {
      problems.push(`Announcement id "${id}" is used more than once.`);
    }
    announcementIds.add(id);

    if (!changelogIds.has(announcement.changelogId)) {
      problems.push(
        `Announcement "${id}" points at changelog entry "${announcement.changelogId}", which does not exist.`,
      );
    }

    const publishedAt = parseAnnouncementDate(announcement.publishedAt);
    const expiresAt = parseAnnouncementDate(announcement.expiresAt);
    if (!publishedAt) {
      problems.push(
        `Announcement "${id}" has publishedAt "${announcement.publishedAt}", which is not a YYYY-MM-DD date.`,
      );
    }
    if (!expiresAt) {
      problems.push(
        `Announcement "${id}" has expiresAt "${announcement.expiresAt}", which is not a YYYY-MM-DD date.`,
      );
    }
    if (!publishedAt || !expiresAt) continue;

    const windowDays = (expiresAt.getTime() - publishedAt.getTime()) / DAY_MS;
    if (windowDays <= 0) {
      problems.push(`Announcement "${id}" expires before it is published.`);
    } else if (windowDays > ANNOUNCEMENT_MAX_WINDOW_DAYS) {
      problems.push(
        `Announcement "${id}" runs ${windowDays} days. The limit is ${ANNOUNCEMENT_MAX_WINDOW_DAYS}.`,
      );
    }

    const daysPastExpiry = (now.getTime() - expiresAt.getTime()) / DAY_MS;
    if (daysPastExpiry > ANNOUNCEMENT_EXPIRY_GRACE_DAYS) {
      problems.push(
        `Announcement "${id}" expired on ${announcement.expiresAt}. Delete it from announcement-registry.server.ts (its changelog entry stays).`,
      );
    }
  }

  return problems;
}
