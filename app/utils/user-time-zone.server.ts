import * as Sentry from '@sentry/react-router';
import { prisma } from '#app/utils/db.server.ts';

// `User.timeZone` is what lets a note be scheduled for the recipient's morning
// while they are offline — the request that delivers it is not theirs, so the
// client hint is not available then. The hint IS available on every document
// request they make, so the root loader remembers it here.
//
// Fire-and-forget, like `queueLogEvent`: a page must never fail, or wait, on
// remembering a time zone.
//
// The caller passes the zone it already read. Comparing here, before any
// statement is sent, is what keeps the common case off the database: an
// UPDATE that matches no rows still takes SQLite's single write lock, and a
// no-op write on every page load timed out behind other writers
// (GIFTPOOL-UI-3A).
export function queueTimeZoneUpdate(
  user: { id: string; timeZone: string | null } | null,
  timeZone: string | null | undefined,
): void {
  if (!user || !timeZone || user.timeZone === timeZone) return;
  // The hint is client-supplied. Anything Intl can't use is worse than
  // nothing, because it would send every future note to UTC silently.
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    return;
  }
  void prisma.user
    // `updateMany`, so an account deleted since the read is a quiet no-op
    // rather than a not-found error in Sentry.
    .updateMany({ where: { id: user.id }, data: { timeZone } })
    .catch((error: unknown) => {
      Sentry.captureException(error);
    });
}
