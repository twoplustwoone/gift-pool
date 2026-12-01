/**
 * @vitest-environment jsdom
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { createRoutesStub } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ActiveAnnouncement } from '#app/utils/announcements.ts';
import { AnnouncementSlot } from './announcement-hint.tsx';

const repeatable: ActiveAnnouncement = {
  id: 'repeatable-items',
  title: 'Multiples welcome',
  body: 'Turn on "Can be gifted more than once" for gift cards.',
  cta: { label: 'Add a gift card', to: '/wishlist?add=1' },
};

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** The interactions posted so far, in order. */
function reported() {
  return fetchMock.mock.calls.map(([url, init]) => {
    expect(url).toBe('/api/announcements');
    const body = init.body as URLSearchParams;
    return `${body.get('announcementId')}:${body.get('interaction')}`;
  });
}

function renderSlot(announcement: ActiveAnnouncement | null) {
  const Stub = createRoutesStub([
    {
      path: '/wishlist',
      Component: () => <AnnouncementSlot announcement={announcement} />,
    },
  ]);
  return render(<Stub initialEntries={['/wishlist']} />);
}

describe('AnnouncementSlot', () => {
  it('renders nothing and reports nothing without an announcement', () => {
    renderSlot(null);
    expect(screen.queryByTestId('announcement-hint')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the hint as a labelled region and reports it seen once', async () => {
    renderSlot(repeatable);
    expect(
      screen.getByRole('region', { name: 'Multiples welcome' }),
    ).toBeTruthy();
    expect(screen.getByText('New')).toBeTruthy();
    await waitFor(() => expect(reported()).toEqual(['repeatable-items:seen']));
  });

  it('disappears at once on dismiss and reports the dismissal', async () => {
    renderSlot(repeatable);
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('announcement-hint')).toBeNull();
    expect(reported()).toEqual([
      'repeatable-items:seen',
      'repeatable-items:dismissed',
    ]);
  });

  it('reports a click on its link', async () => {
    renderSlot(repeatable);
    await userEvent.click(
      screen.getByRole('link', { name: 'Add a gift card' }),
    );
    expect(reported()).toContain('repeatable-items:cta_clicked');
  });

  it('keeps showing after the loader stops returning it', async () => {
    // After the "seen" report the server retires the announcement, so a
    // revalidation hands the slot null. It must not vanish mid-visit.
    let setAnnouncement: (a: ActiveAnnouncement | null) => void = () => {};
    const Host = () => {
      const [announcement, set] = useState<ActiveAnnouncement | null>(
        repeatable,
      );
      setAnnouncement = set;
      return <AnnouncementSlot announcement={announcement} />;
    };
    const Stub = createRoutesStub([{ path: '/', Component: Host }]);
    render(<Stub initialEntries={['/']} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() => setAnnouncement(null));
    expect(await screen.findByTestId('announcement-hint')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports nothing while hidden, and reports once shown', async () => {
    let setHidden: (hidden: boolean) => void = () => {};
    const Host = () => {
      const [hidden, set] = useState(true);
      setHidden = set;
      return <AnnouncementSlot announcement={repeatable} hidden={hidden} />;
    };
    const Stub = createRoutesStub([{ path: '/', Component: Host }]);
    render(<Stub initialEntries={['/']} />);

    expect(screen.queryByTestId('announcement-hint')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    act(() => setHidden(false));
    expect(await screen.findByTestId('announcement-hint')).toBeTruthy();
    await waitFor(() => expect(reported()).toEqual(['repeatable-items:seen']));
  });

  it('stays quiet when the report fails', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    renderSlot(repeatable);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByTestId('announcement-hint')).toBeTruthy();
  });
});
