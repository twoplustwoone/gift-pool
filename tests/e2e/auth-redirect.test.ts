import { type Page } from '@playwright/test';
import { expect, test } from '#tests/playwright-utils.ts';

// GIFTPOOL-UI-37: landing on a single-fetch URL (`/wishlist.data?_routes=…`)
// as if it were a page crashes the router with
// `No result found for routeId "root"`.

const LEAKED_DATA_URL = '/wishlist.data?_routes=routes/wishlist+/index';

async function submitLogin(page: Page, username: string) {
  await page.getByRole('textbox', { name: /username/i }).fill(username);
  await page.getByRole('textbox', { name: /password/i }).fill(username);
  await page.getByRole('button', { name: /log in/i }).click();
}

test('a session lost mid-visit returns the user to the page they were opening', async ({
  page,
  login,
}) => {
  const user = await login();
  await page.goto('/settings/profile');
  const wishlistLink = page
    .getByRole('link', { name: 'Wishlist', exact: true })
    .first();
  await expect(wishlistLink).toBeVisible();

  // Only a client-side navigation goes through single fetch, so the app has
  // to be hydrated before the click.
  await page.waitForLoadState('networkidle');
  await page.context().clearCookies({ name: 'en_session' });

  const dataRequest = page.waitForRequest((request) =>
    new URL(request.url()).pathname.startsWith('/wishlist.data'),
  );
  await wishlistLink.click();
  await dataRequest;

  await expect(page).toHaveURL(/\/login\?/);
  expect(new URL(page.url()).searchParams.get('redirectTo')).toBe('/wishlist');

  await submitLogin(page, user.username);
  await expect(page).toHaveURL(/\/wishlist$/);
});

// Login links minted before the leak was fixed are still out there: in open
// tabs, browser history and bookmarks.
test('a login link that already carries a data URL lands on the page', async ({
  page,
  insertNewUser,
}) => {
  const user = await insertNewUser();
  await page.goto(
    `/login?${new URLSearchParams({ redirectTo: LEAKED_DATA_URL })}`,
  );
  await submitLogin(page, user.username);
  await expect(page).toHaveURL(/\/wishlist$/);
  await expect(page.getByRole('button', { name: /^Add item$/ })).toBeVisible();
});
