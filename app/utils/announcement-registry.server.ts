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
import { prisma } from './db.server.ts';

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

// Predicates: one indexed lookup each (WishlistItem is indexed by ownerId).

/** Has at least one item on their wishlist right now. */
const ownsActiveWishlistItems: AnnouncementPredicate = async ({ userId }) =>
  (await prisma.wishlistItem.findFirst({
    where: { ownerId: userId, status: 'ACTIVE' },
    select: { id: true },
  })) !== null;

/**
 * Has taken an item off as received or not wanted, even if they undid it.
 * The transition rows go when an unreferenced removed item is hard-deleted,
 * so the analytics events the sweep logs under the owner once a removal
 * outlives its undo window are the durable record.
 */
const hasRemovedAnItemWithAReason: AnnouncementPredicate = async ({ userId }) =>
  (await prisma.wishlistItemTransition.findFirst({
    where: {
      wishlistItem: { ownerId: userId },
      kind: { in: ['RECEIVED', 'NOT_WANTED'] },
    },
    select: { id: true },
  })) !== null ||
  (await prisma.analyticsEvent.findFirst({
    where: {
      userId,
      name: { in: ['wishlist_item_received', 'wishlist_item_not_wanted'] },
    },
    select: { id: true },
  })) !== null;

/** Has marked at least one item "Can be gifted more than once". */
const hasARepeatableItem: AnnouncementPredicate = async ({ userId }) =>
  // includes-removed-wishlist-items: a repeatable item the owner has since removed still shows they've used the feature, so the hint stays retired.
  (await prisma.wishlistItem.findFirst({
    where: { ownerId: userId, repeatable: true },
    select: { id: true },
  })) !== null;

export const ANNOUNCEMENTS: readonly Announcement[] = [
  {
    id: 'item-received-not-wanted',
    changelogId: 'item-received-not-wanted',
    placement: 'own-wishlist',
    publishedAt: '2026-12-01',
    expiresAt: '2027-03-01',
    title: 'Say why an item comes off your list',
    body: 'Under "Remove from wishlist", pick "Already got it" or "Don\'t want it anymore". Anyone planning to give it hears about it after 5 minutes, so you have time to undo.',
    audience: ownsActiveWishlistItems,
    retireWhen: hasRemovedAnItemWithAReason,
  },
  {
    id: 'repeatable-items',
    changelogId: 'repeatable-items',
    placement: 'own-wishlist',
    publishedAt: '2026-12-01',
    expiresAt: '2027-03-01',
    title: 'Multiples welcome',
    body: 'Turn on "Can be gifted more than once" for gift cards or anything you\'d like more than one of. It never shows as claimed, so several friends can give it.',
    cta: { label: 'Add a gift card', to: '/wishlist?add=1' },
    audience: ownsActiveWishlistItems,
    retireWhen: hasARepeatableItem,
  },
];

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
  const changelogIds = new Set(changelog.map((entry) => entry.id));
  return [
    ...findChangelogProblems(changelog),
    ...announcements.flatMap((announcement, index) => [
      ...findIdProblems(
        'Announcement',
        announcement.id,
        announcements.slice(0, index).map((a) => a.id),
      ),
      ...(changelogIds.has(announcement.changelogId)
        ? []
        : [
            `Announcement "${announcement.id}" points at changelog entry "${announcement.changelogId}", which does not exist.`,
          ]),
      ...findDateProblems(announcement, now),
    ]),
  ];
}

function findChangelogProblems(changelog: readonly ChangelogEntry[]) {
  return changelog.flatMap((entry, index) => [
    ...findIdProblems(
      'Changelog entry',
      entry.id,
      changelog.slice(0, index).map((e) => e.id),
      'Changelog id',
    ),
    ...(parseAnnouncementDate(entry.date)
      ? []
      : [
          `Changelog entry "${entry.id}" has date "${entry.date}", which is not a YYYY-MM-DD date.`,
        ]),
  ]);
}

function findIdProblems(
  label: string,
  id: string,
  earlierIds: string[],
  duplicateLabel = `${label} id`,
) {
  const problems: string[] = [];
  if (!ID_PATTERN.test(id)) {
    problems.push(`${label} "${id}" needs a kebab-case id.`);
  }
  if (earlierIds.includes(id)) {
    problems.push(`${duplicateLabel} "${id}" is used more than once.`);
  }
  return problems;
}

function findDateProblems(announcement: Announcement, now: Date) {
  const { id } = announcement;
  const publishedAt = parseAnnouncementDate(announcement.publishedAt);
  const expiresAt = parseAnnouncementDate(announcement.expiresAt);
  const problems: string[] = [];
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
  if (!publishedAt || !expiresAt) return problems;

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
  return problems;
}
