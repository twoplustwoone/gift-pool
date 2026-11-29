/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { type WishlistItem } from '../wishlist-item-state';
import { useWishlistItemChanges } from './use-wishlist-item-changes';

const { revalidate, toast } = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
  });
  return { revalidate: vi.fn(), toast };
});

vi.mock('react-router', () => ({
  useRevalidator: () => ({ revalidate }),
}));
vi.mock('sonner', () => ({ toast }));
vi.mock('#app/utils/analytics.client.ts', () => ({ track: vi.fn() }));
vi.mock('#app/utils/client-mutation-id.ts', () => ({
  createClientMutationId: () => 'mutation-id',
}));

const item = (id: string, status = 'ACTIVE', sortOrder = 0): WishlistItem =>
  ({
    id,
    title: `Item ${id}`,
    ownerId: 'owner',
    status,
    sortOrder,
    updatedAt: new Date('2026-01-01'),
  }) as unknown as WishlistItem;

const SERVER_ITEMS = [item('a', 'ACTIVE', 0), item('b', 'ACTIVE', 1)];
const PAST_ITEMS = [item('a', 'ARCHIVED')];

function deferredFetch() {
  const pending: Array<{ change: string; resolve: (ok: boolean) => void }> = [];
  const fetchMock = vi.fn((_url: string, init: RequestInit) => {
    const change = (init.body as FormData).get('change') as string;
    return new Promise<Response>((resolve) => {
      pending.push({
        change,
        resolve: (ok) =>
          resolve(
            new Response(
              JSON.stringify({ ok, error: ok ? undefined : 'Nope' }),
              {
                status: ok ? 200 : 404,
              },
            ),
          ),
      });
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, pending };
}

function renderChanges() {
  return renderHook(() =>
    useWishlistItemChanges({
      serverItems: SERVER_ITEMS,
      userId: 'owner',
      onViewChange: vi.fn(),
    }),
  );
}

const undoAction = () =>
  (toast.mock.calls.at(-1)?.[1] as { action: { onClick: () => void } }).action
    .onClick;

describe('useWishlistItemChanges', () => {
  it('moves a received item to Past items at once and offers Undo', async () => {
    const { pending } = deferredFetch();
    const { result } = renderChanges();

    act(() => result.current.handleItemChange('a', 'RECEIVED'));

    expect(result.current.items.find((i) => i.id === 'a')?.status).toBe(
      'ARCHIVED',
    );
    expect(result.current.showEducation).toBe(true);
    expect(toast).toHaveBeenCalledWith(
      'Moved to Past items',
      expect.objectContaining({
        action: expect.objectContaining({ label: 'Undo' }),
      }),
    );
    await waitFor(() =>
      expect(pending.map((p) => p.change)).toEqual(['RECEIVED']),
    );
  });

  it('takes an unwanted item off the list, and Undo puts it back in its place only after the removal reached the server', async () => {
    const { fetchMock, pending } = deferredFetch();
    const { result } = renderChanges();

    act(() => result.current.handleItemChange('a', 'NOT_WANTED'));
    expect(result.current.items.map((i) => i.id)).toEqual(['b']);
    expect(toast).toHaveBeenCalledWith(
      'Removed from your wishlist',
      expect.anything(),
    );

    act(() => undoAction()());
    expect(result.current.items.map((i) => i.id)).toEqual(['a', 'b']);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    await act(async () => pending[0]!.resolve(true));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(pending.map((p) => p.change)).toEqual(['NOT_WANTED', 'RESTORED']);
    expect(revalidate).not.toHaveBeenCalled();

    await act(async () => pending[1]!.resolve(true));
    await waitFor(() => expect(revalidate).toHaveBeenCalledTimes(1));
  });

  it('puts the item back and says so when the server refuses', async () => {
    const { pending } = deferredFetch();
    const { result } = renderChanges();

    act(() => result.current.handleItemChange('b', 'NOT_WANTED'));
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => pending[0]!.resolve(false));

    await waitFor(() =>
      expect(result.current.items.map((i) => i.id)).toEqual(['a', 'b']),
    );
    expect(toast.error).toHaveBeenCalledWith('Unable to update wishlist item', {
      description: 'Nope',
    });
  });

  it('takes back the Past items introduction when "Already got it" fails', async () => {
    localStorage.clear();
    const { pending } = deferredFetch();
    const { result } = renderChanges();

    act(() => result.current.handleItemChange('a', 'RECEIVED'));
    expect(result.current.showEducation).toBe(true);
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => pending[0]!.resolve(false));

    await waitFor(() => expect(result.current.showEducation).toBe(false));
    expect(result.current.educationSeen).toBe(false);
    expect(localStorage.getItem('past_items_edu_seen_owner')).toBeNull();
    expect(result.current.items.find((i) => i.id === 'a')?.status).toBe(
      'ACTIVE',
    );
  });

  it('sends an undone removal from Past items back to Past items', async () => {
    const { pending } = deferredFetch();
    const { result } = renderHook(() =>
      useWishlistItemChanges({
        serverItems: PAST_ITEMS,
        userId: 'owner',
        onViewChange: vi.fn(),
      }),
    );

    act(() => result.current.handleItemChange('a', 'NOT_WANTED'));
    act(() => undoAction()());
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => pending[0]!.resolve(true));

    await waitFor(() =>
      expect(pending.map((p) => p.change)).toEqual(['NOT_WANTED', 'RECEIVED']),
    );
    expect(result.current.items[0]?.status).toBe('ARCHIVED');
    expect(toast.success).toHaveBeenCalledWith('Back in Past items', {
      duration: 2000,
    });
  });

  it('puts a past item back on the wishlist with no undo toast', async () => {
    const { pending } = deferredFetch();
    const { result } = renderHook(() =>
      useWishlistItemChanges({
        serverItems: PAST_ITEMS,
        userId: 'owner',
        onViewChange: vi.fn(),
      }),
    );

    act(() => result.current.handleItemChange('a', 'RESTORED'));

    expect(result.current.items[0]?.status).toBe('ACTIVE');
    expect(toast).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Back on your wishlist', {
      duration: 2000,
    });
    await waitFor(() =>
      expect(pending.map((p) => p.change)).toEqual(['RESTORED']),
    );
  });
});
