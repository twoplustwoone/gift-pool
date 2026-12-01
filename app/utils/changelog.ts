/**
 * The permanent "What's new" list. Entries never expire: they are the record
 * of what changed, shown on the What's new page.
 *
 * Temporary in-app hints about an entry live separately in
 * `announcement-registry.server.ts` and point back here by `changelogId`.
 * Deleting an expired announcement never touches its changelog entry.
 *
 * Client-safe: plain data, no server imports.
 */

export type ChangelogEntry = {
  /** Stable kebab-case id. Announcements reference it; never reuse one. */
  id: string;
  /** Ship date shown on the page, `YYYY-MM-DD`. */
  date: string;
  title: string;
  body: string;
  /** Where the feature lives, when there is one place to send someone. */
  link?: { label: string; to: string };
};

/** Newest first. */
export const CHANGELOG_ENTRIES: readonly ChangelogEntry[] = [];
