import { expect, test } from '#tests/playwright-utils.ts';

// GIFTPOOL-UI-37: iOS Safari can restore a discarded tab by pairing the HTML
// of the document it originally loaded with the URL the app had since
// navigated to: log in, land on /exchanges without a page load, come back later
// and /exchanges hydrates from the /login HTML. Chromium never does this, so the
// test serves the wrong HTML once itself.
test('a page restored with another page’s HTML recovers instead of crashing', async ({
  page,
  login,
}) => {
  await login();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  let served = 0;
  await page.route(
    (url) => url.pathname === '/exchanges',
    async (route) => {
      served++;
      if (served > 1) return route.fallback();
      const response = await route.fetch({
        url: new URL('/login?redirectTo=%2Fexchanges', route.request().url())
          .href,
        headers: { ...route.request().headers(), cookie: '' },
      });
      await route.fulfill({ response });
    },
  );

  await page.goto('/exchanges#list');

  await expect(
    page.getByRole('link', { name: /new exchange|start an exchange/i }).first(),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/exchanges#list$/);
  expect(served).toBe(2);
  expect(errors.filter((e) => /No result found|#418/.test(e))).toEqual([]);
});
