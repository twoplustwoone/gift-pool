// iOS Safari can restore a discarded tab by pairing the HTML it originally
// loaded with the URL the app had client-side navigated to since: log in,
// land on /exchanges/abc without a page load, come back hours later, and
// /exchanges/abc starts up from the /login HTML. React Router assumes the two
// match, finds no data for the page's routes and crashes with `No result
// found for routeId` (GIFTPOOL-UI-37).

const RELOAD_KEY = 'mismatchedDocumentReload';

/**
 * Reloads when this document was rendered for a different page than the URL.
 * Returns whether it did, in which case the caller must not hydrate.
 *
 * Never reloads twice in a row: if the reload brings back another mismatch,
 * the app starts as it is. A matching load re-arms it, because the same tab
 * (and its sessionStorage) can be restored many times.
 */
export function reloadIfDocumentMismatched() {
  const renderedPath = document.querySelector<HTMLMetaElement>(
    'meta[name="rendered-path"]',
  )?.content;

  try {
    if (!renderedPath || renderedPath === window.location.pathname) {
      sessionStorage.removeItem(RELOAD_KEY);
      return false;
    }
    if (sessionStorage.getItem(RELOAD_KEY)) return false;
    sessionStorage.setItem(RELOAD_KEY, '1');
  } catch {
    // Storage is blocked, so a reload loop couldn't be ruled out.
    return false;
  }

  window.location.reload();
  return true;
}
