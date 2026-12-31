import { safeRedirect } from 'remix-utils/safe-redirect';
import { getRoutePath } from './route-url.ts';

const BASE_URL = 'http://localhost';

/**
 * `safeRedirect` for a user-supplied `redirectTo`, which also maps a leaked
 * single-fetch URL (`/wishlist.data?_routes=…`) back to its page.
 *
 * `requireUserId` no longer creates such links, but ones it created earlier
 * survive in open tabs, history and bookmarks. Following one crashes the
 * router with `No result found for routeId "root"` (GIFTPOOL-UI-37).
 */
export function safeRedirectPath(to: string | null | undefined) {
  const safe = safeRedirect(to);
  if (!URL.canParse(safe, BASE_URL)) return '/';
  const url = new URL(safe, BASE_URL);
  // `safeRedirect` lets `/<tab>/evil.example` through, but URL parsers (and
  // browsers) drop the tab and read it as another host.
  if (url.origin !== BASE_URL) return '/';
  if (!url.pathname.endsWith('.data')) return safe;
  // Re-checked, so that normalizing can't produce an off-site target.
  return safeRedirect(`${getRoutePath(url)}${url.hash}`);
}
