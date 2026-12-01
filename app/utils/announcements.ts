/**
 * Client-safe announcement types, shared by the loaders that pick an
 * announcement (announcements.server.ts) and the hint that shows it.
 */

/** What a loader hands to the page. Serializable; no predicates. */
export type ActiveAnnouncement = {
  id: string;
  title: string;
  body: string;
  cta: { label: string; to: string } | null;
};

export const ANNOUNCEMENT_INTERACTIONS = [
  'seen',
  'dismissed',
  'cta_clicked',
] as const;
export type AnnouncementInteraction =
  (typeof ANNOUNCEMENT_INTERACTIONS)[number];
