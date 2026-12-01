/**
 * @vitest-environment jsdom
 */
import { render, screen, within } from '@testing-library/react';
import { createRoutesStub } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  CHANGELOG_ENTRIES,
  type ChangelogEntry,
} from '#app/utils/changelog.ts';
import { WhatsNewPage } from './whats-new.tsx';

function renderPage(entries: readonly ChangelogEntry[]) {
  const Stub = createRoutesStub([
    { path: '/whats-new', Component: () => <WhatsNewPage entries={entries} /> },
  ]);
  return render(<Stub initialEntries={['/whats-new']} />);
}

describe("What's new page", () => {
  it('lists every changelog entry, newest first, with its date and link', () => {
    renderPage(CHANGELOG_ENTRIES);
    const list = screen.getByRole('list', { name: 'Changes, newest first' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(CHANGELOG_ENTRIES.length);

    const first = CHANGELOG_ENTRIES[0]!;
    expect(
      within(items[0]!).getByRole('heading', { name: first.title }),
    ).toBeTruthy();
    expect(
      within(items[0]!).getByText('November 29, 2026').getAttribute('datetime'),
    ).toBe('2026-11-29');
    expect(
      within(items[0]!)
        .getByRole('link', { name: 'Open your wishlist' })
        .getAttribute('href'),
    ).toBe('/wishlist');
  });

  it('renders an entry without a link', () => {
    renderPage([
      { id: 'a', date: '2026-07-19', title: 'No link here', body: 'Body.' },
    ]);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows a quiet empty state with no entries', () => {
    renderPage([]);
    expect(screen.getByText('Nothing new yet')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });
});
