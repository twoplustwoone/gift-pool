import { parseWithZod } from '@conform-to/zod';
import { data, type ActionFunctionArgs } from 'react-router';
import { z } from 'zod';
import { requireUserId } from '#app/utils/auth.server.ts';
import {
  markItemNotWanted,
  markItemReceived,
  restoreItem,
} from '#app/utils/wishlist-item-lifecycle.server.ts';
import { ownerItemChanges } from '#app/utils/wishlist.ts';

const WishlistItemChangeSchema = z.object({
  intent: z.literal('change-wishlist-item'),
  wishlistItemId: z.string(),
  change: z.enum(ownerItemChanges),
  clientMutationId: z.string().min(1).optional(),
});

const APPLY_CHANGE = {
  RECEIVED: markItemReceived,
  NOT_WANTED: markItemNotWanted,
  RESTORED: restoreItem,
} as const;

/**
 * The owner's "Already got it", "Don't want it anymore" and "Put back". The
 * toast's Undo sends whichever of these returns the item to where it was;
 * the lifecycle folds it into the pending change, so a quick undo sends
 * nobody anything. Claims, pools and notifications are settled later by the
 * item-transition sweep, so this answers the same way whether or not anyone
 * had claimed the item.
 */
export async function action({ request }: ActionFunctionArgs) {
  const userId = await requireUserId(request);
  const formData = await request.formData();
  const clientMutationIdRaw = formData.get('clientMutationId');
  const clientMutationId =
    typeof clientMutationIdRaw === 'string' && clientMutationIdRaw.length > 0
      ? clientMutationIdRaw
      : null;
  const submission = parseWithZod(formData, {
    schema: WishlistItemChangeSchema,
  });
  if (submission.status !== 'success') {
    return data(
      { ok: false, error: 'Invalid request.', clientMutationId },
      { status: 400 },
    );
  }

  const { wishlistItemId, change } = submission.value;
  const result = await APPLY_CHANGE[change](userId, wishlistItemId);
  if (!result.ok) {
    return data(
      { ok: false, error: 'Wishlist item not found.', clientMutationId },
      { status: 404 },
    );
  }
  return { ok: true, status: result.status, clientMutationId };
}
