import { describe, expect, it } from 'vitest';
import { safeRedirectPath } from './safe-redirect.server.ts';

describe('safeRedirectPath', () => {
  it.each([
    ['/wishlist.data?_routes=routes/wishlist+/index', '/wishlist'],
    [
      '/pools/abc.data?view=all&_routes=root#ideas',
      '/pools/abc?view=all#ideas',
    ],
    ['/settings/profile/_.data?index', '/settings/profile/'],
    ['/_root.data?_routes=root', '/'],
  ])('maps the leaked data URL %s to %s', (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each(['/', '/groups/join/abc', '/search?q=a%20b&file=x.data#top'])(
    'leaves the page URL %s untouched',
    (input) => {
      expect(safeRedirectPath(input)).toBe(input);
    },
  );

  it.each([
    undefined,
    null,
    '',
    'https://evil.example',
    '//evil.example',
    '//evil.example/x.data',
    '/\\evil.example/x.data',
    '/\t/evil.example',
    '/\t/evil.example.data',
    '/\t/[.data',
    '/.//evil.example/x.data',
  ])('falls back to / for the unsafe target %j', (input) => {
    expect(safeRedirectPath(input)).toBe('/');
  });
});
