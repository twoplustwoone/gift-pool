import { useCallback, useEffect, useRef, useState } from 'react';
import { useRevalidator } from 'react-router';
import { toast } from 'sonner';

import { track } from '#app/utils/analytics.client.ts';
import { createClientMutationId } from '#app/utils/client-mutation-id.ts';
import { type OwnerItemChange } from '#app/utils/wishlist.ts';

import {
  compareItemsBySortOrder,
  type WishlistItem,
} from '../wishlist-item-state';

const UNDO_WINDOW_MS = 6000;
const UNDO_TOAST_ID = 'wishlist-remove';

// The toast after each choice. Copy is identical for claimed and unclaimed
// items: anything else would tell the owner someone had claimed it.
const UNDOABLE_TOAST: Partial<Record<OwnerItemChange, string>> = {
  RECEIVED: 'Moved to Past items',
  NOT_WANTED: 'Removed from your wishlist',
};

const REMOVAL_REASON = {
  RECEIVED: 'received',
  NOT_WANTED: 'not_wanted',
} as const;

type Snapshot = { item: WishlistItem; index: number };

function applyChange(
  items: WishlistItem[],
  itemId: string,
  change: OwnerItemChange,
): WishlistItem[] {
  if (change === 'NOT_WANTED')
    return items.filter((item) => item.id !== itemId);
  const status = change === 'RECEIVED' ? 'ARCHIVED' : 'ACTIVE';
  return items.map((item) => (item.id === itemId ? { ...item, status } : item));
}

function restoreSnapshot(items: WishlistItem[], snapshot: Snapshot) {
  const rest = items.filter((item) => item.id !== snapshot.item.id);
  rest.splice(Math.min(snapshot.index, rest.length), 0, snapshot.item);
  return rest;
}

/**
 * Owner choices on wishlist items: "Already got it", "Don't want it anymore",
 * "Put back", and the toast's Undo. Each change shows immediately, then goes
 * to the server strictly in order, so an Undo can never arrive before the
 * change it reverses. The list resyncs from the loader once nothing is left
 * in flight.
 */
export const useWishlistItemChanges = ({
  serverItems,
  userId,
  onViewChange,
}: {
  serverItems: WishlistItem[];
  userId: string;
  onViewChange: (view: 'wishlist' | 'past') => void;
}) => {
  const [items, setItems] = useState<WishlistItem[]>(() =>
    [...serverItems].sort(compareItemsBySortOrder),
  );
  const [educationSeen, setEducationSeen] = useState(false);
  const [showEducation, setShowEducation] = useState(false);
  const revalidator = useRevalidator();
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());
  const inFlightRef = useRef(0);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (inFlightRef.current > 0) return;
    setItems([...serverItems].sort(compareItemsBySortOrder));
  }, [serverItems]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setEducationSeen(
      window.localStorage.getItem(`past_items_edu_seen_${userId}`) === '1',
    );
  }, [userId]);

  useEffect(
    () => () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    },
    [],
  );

  const send = useCallback(
    (
      itemId: string,
      change: OwnerItemChange,
      onFailure: (message: string) => void,
    ) => {
      inFlightRef.current += 1;
      const request = queueRef.current.then(async () => {
        const body = new FormData();
        body.set('intent', 'change-wishlist-item');
        body.set('wishlistItemId', itemId);
        body.set('change', change);
        body.set('clientMutationId', createClientMutationId());
        const response = await fetch('/wishlist/status', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { Accept: 'application/json' },
          body,
        });
        const payload = (await response.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!response.ok || !payload?.ok) {
          throw new Error(payload?.error ?? 'Please try again.');
        }
      });
      queueRef.current = request.catch(() => {});
      request
        .catch((error: unknown) =>
          onFailure(
            error instanceof Error ? error.message : 'Please try again.',
          ),
        )
        .finally(() => {
          inFlightRef.current -= 1;
          if (inFlightRef.current === 0) void revalidator.revalidate();
        });
    },
    [revalidator],
  );

  const markEducationSeen = useCallback(() => {
    setEducationSeen(true);
    setShowEducation(false);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(`past_items_edu_seen_${userId}`, '1');
    }
  }, [userId]);

  const clearUndoTimer = () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoTimerRef.current = null;
  };

  const undo = useCallback(
    (snapshot: Snapshot, change: OwnerItemChange) => {
      clearUndoTimer();
      toast.dismiss(UNDO_TOAST_ID);
      setItems((prev) => restoreSnapshot(prev, snapshot));
      // Undo is the move back to where the item was, not a revert of the
      // server's pending change: when this tap cancelled an earlier pending
      // one (a put-back, say), only the move back restores that too.
      const backOnWishlist = snapshot.item.status === 'ACTIVE';
      send(
        snapshot.item.id,
        backOnWishlist ? 'RESTORED' : 'RECEIVED',
        (message) => {
          toast.error('Unable to undo', { description: message });
        },
      );
      toast.success(
        backOnWishlist ? 'Back on your wishlist' : 'Back in Past items',
        { duration: 2000 },
      );
      track('wishlist_item_undo_clicked', {
        itemId: snapshot.item.id,
        wishlistId: userId,
        reason: REMOVAL_REASON[change as keyof typeof REMOVAL_REASON],
        position_before: snapshot.index,
        timestamp: Date.now(),
      });
      if (backOnWishlist) onViewChange('wishlist');
      if (showEducation) markEducationSeen();
    },
    [markEducationSeen, onViewChange, send, showEducation, userId],
  );

  const handleItemChange = useCallback(
    (itemId: string, change: OwnerItemChange) => {
      const index = itemsRef.current.findIndex((item) => item.id === itemId);
      const item = itemsRef.current[index];
      if (!item) return;
      const snapshot: Snapshot = { item, index };

      setItems((prev) => applyChange(prev, itemId, change));
      const introducesPastItems =
        change === 'RECEIVED' && item.status === 'ACTIVE' && !educationSeen;
      send(itemId, change, (message) => {
        setItems((prev) => restoreSnapshot(prev, snapshot));
        // Nothing reached Past items, so the introduction waits for one that does.
        if (introducesPastItems) {
          setShowEducation(false);
          setEducationSeen(false);
          window.localStorage.removeItem(`past_items_edu_seen_${userId}`);
        }
        toast.error('Unable to update wishlist item', { description: message });
      });

      const title = UNDOABLE_TOAST[change];
      if (!title) {
        clearUndoTimer();
        toast.dismiss(UNDO_TOAST_ID);
        toast.success('Back on your wishlist', { duration: 2000 });
        return;
      }

      const reason = REMOVAL_REASON[change as keyof typeof REMOVAL_REASON];
      track('wishlist_item_removed', {
        itemId,
        wishlistId: userId,
        reason,
        position_before: index,
        timestamp: Date.now(),
      });
      if (introducesPastItems) {
        setShowEducation(true);
        setEducationSeen(true);
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(`past_items_edu_seen_${userId}`, '1');
        }
      }
      clearUndoTimer();
      toast(title, {
        id: UNDO_TOAST_ID,
        duration: UNDO_WINDOW_MS,
        position: 'bottom-center',
        action: { label: 'Undo', onClick: () => undo(snapshot, change) },
      });
      undoTimerRef.current = setTimeout(() => {
        undoTimerRef.current = null;
        track('wishlist_item_undo_expired', {
          itemId,
          wishlistId: userId,
          reason,
          position_before: index,
          timestamp: Date.now(),
        });
      }, UNDO_WINDOW_MS);
    },
    [educationSeen, send, undo, userId],
  );

  return {
    items,
    setItems,
    showEducation,
    educationSeen,
    markEducationSeen,
    handleItemChange,
  };
};
