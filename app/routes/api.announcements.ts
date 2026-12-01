import { data, type ActionFunctionArgs } from 'react-router';
import { z } from 'zod';
import { recordAnnouncementInteraction } from '#app/utils/announcements.server.ts';
import { ANNOUNCEMENT_INTERACTIONS } from '#app/utils/announcements.ts';
import { requireUserId } from '#app/utils/auth.server.ts';

const InteractionSchema = z.object({
  announcementId: z.string().min(1).max(100),
  interaction: z.enum(ANNOUNCEMENT_INTERACTIONS),
});

/**
 * Records what the signed-in user did with a feature announcement. The page
 * posts here with a plain fetch, not a fetcher, so recording a view never
 * revalidates the page's loaders.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    throw new Response('Method not allowed', { status: 405 });
  }
  const userId = await requireUserId(request);
  const parsed = InteractionSchema.safeParse(
    Object.fromEntries(await request.formData()),
  );
  if (!parsed.success) {
    return data({ ok: false }, { status: 400 });
  }
  const result = await recordAnnouncementInteraction({
    userId,
    ...parsed.data,
  });
  return data(result, { status: result.ok ? 200 : 404 });
}
