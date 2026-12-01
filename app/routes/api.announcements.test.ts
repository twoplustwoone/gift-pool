/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest';
import {
  getRouteResultData,
  toActionArgs,
} from '#tests/route-module-test-utils.ts';

const requireUserId = vi.hoisted(() => vi.fn());
const recordAnnouncementInteraction = vi.hoisted(() => vi.fn());

vi.mock('#app/utils/auth.server.ts', () => ({ requireUserId }));
vi.mock('#app/utils/announcements.server.ts', () => ({
  recordAnnouncementInteraction,
}));

const { action } = await import('./api.announcements.ts');

function post(body: Record<string, string>, method = 'POST') {
  return action(
    toActionArgs({
      context: {},
      params: {},
      request: new Request('https://giftpool.app/api/announcements', {
        method,
        body: method === 'GET' ? undefined : new URLSearchParams(body),
      }),
    }),
  );
}

async function statusAndData(result: unknown) {
  const { init } = result as { init?: { status?: number } };
  return {
    status: init?.status ?? 200,
    data: await getRouteResultData<unknown>(result),
  };
}

describe('POST /api/announcements', () => {
  it('records the interaction for the signed-in user', async () => {
    requireUserId.mockResolvedValue('user-1');
    recordAnnouncementInteraction.mockResolvedValue({
      ok: true,
      recorded: true,
    });

    expect(
      await statusAndData(
        await post({ announcementId: 'repeatable-items', interaction: 'seen' }),
      ),
    ).toEqual({ status: 200, data: { ok: true, recorded: true } });
    expect(recordAnnouncementInteraction).toHaveBeenCalledWith({
      userId: 'user-1',
      announcementId: 'repeatable-items',
      interaction: 'seen',
    });
  });

  it('answers 404 for an id the registry does not have', async () => {
    requireUserId.mockResolvedValue('user-1');
    recordAnnouncementInteraction.mockResolvedValue({ ok: false });

    expect(
      (
        await statusAndData(
          await post({ announcementId: 'made-up', interaction: 'dismissed' }),
        )
      ).status,
    ).toBe(404);
  });

  it('rejects an unknown interaction without recording anything', async () => {
    requireUserId.mockResolvedValue('user-1');

    expect(
      (
        await statusAndData(
          await post({
            announcementId: 'repeatable-items',
            interaction: 'liked',
          }),
        )
      ).status,
    ).toBe(400);
    expect(recordAnnouncementInteraction).not.toHaveBeenCalled();
  });

  it('requires a signed-in user', async () => {
    requireUserId.mockRejectedValue(new Response(null, { status: 302 }));

    await expect(
      post({ announcementId: 'repeatable-items', interaction: 'seen' }),
    ).rejects.toMatchObject({ status: 302 });
    expect(recordAnnouncementInteraction).not.toHaveBeenCalled();
  });

  it('only accepts POST', async () => {
    await expect(post({}, 'GET')).rejects.toMatchObject({ status: 405 });
  });
});
