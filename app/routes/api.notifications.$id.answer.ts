import { data, type ActionFunctionArgs } from 'react-router';
import { requireUserId } from '#app/utils/auth.server.ts';
import { answerGiverQuestion } from '#app/utils/gift-giver-answers.server.ts';

export async function action({ request, params }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    throw new Response('Method not allowed', { status: 405 });
  }
  const userId = await requireUserId(request);
  const answer = (await request.formData()).get('answer');
  if (!params.id || (answer !== 'YES' && answer !== 'NO')) {
    return data({ ok: false, reason: 'invalid' }, { status: 400 });
  }
  const result = await answerGiverQuestion(userId, params.id, answer);
  if (result.ok) return result;
  return data(result, { status: result.reason === 'stale' ? 409 : 404 });
}
