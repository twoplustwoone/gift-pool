/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest';
import { toActionArgs } from '#tests/route-module-test-utils.ts';

const requireUserId = vi.hoisted(() => vi.fn());
const answerGiverQuestion = vi.hoisted(() => vi.fn());

vi.mock('#app/utils/auth.server.ts', () => ({ requireUserId }));
vi.mock('#app/utils/gift-giver-answers.server.ts', () => ({
  answerGiverQuestion,
}));

import { action } from './api.notifications.$id.answer.ts';

function post(answer: string | null, method = 'POST') {
  requireUserId.mockResolvedValue('user-1');
  const body = new FormData();
  if (answer !== null) body.set('answer', answer);
  return action(
    toActionArgs({
      context: {},
      params: { id: 'notification-1' },
      request: new Request(
        'https://giftpool.app/api/notifications/notification-1/answer',
        method === 'POST' ? { method, body } : { method },
      ),
    }),
  );
}

const status = (result: unknown) =>
  (result as { init?: { status?: number } }).init?.status;

describe('notification answer route', () => {
  it('passes a valid answer through for the signed-in user', async () => {
    answerGiverQuestion.mockResolvedValue({ ok: true, unreadCount: 3 });

    await expect(post('NO')).resolves.toEqual({ ok: true, unreadCount: 3 });
    expect(answerGiverQuestion).toHaveBeenCalledWith(
      'user-1',
      'notification-1',
      'NO',
    );
  });

  it('rejects anything but YES or NO without touching the question', async () => {
    expect(status(await post('MAYBE'))).toBe(400);
    expect(status(await post(null))).toBe(400);
    expect(answerGiverQuestion).not.toHaveBeenCalled();
  });

  it('maps a stale question to 409 and a missing one to 404', async () => {
    answerGiverQuestion.mockResolvedValueOnce({
      ok: false,
      reason: 'stale',
      unreadCount: 0,
    });
    expect(status(await post('YES'))).toBe(409);
    answerGiverQuestion.mockResolvedValueOnce({
      ok: false,
      reason: 'not-found',
      unreadCount: 0,
    });
    expect(status(await post('YES'))).toBe(404);
  });

  it('only accepts POST', async () => {
    await expect(post(null, 'GET')).rejects.toMatchObject({ status: 405 });
  });
});
