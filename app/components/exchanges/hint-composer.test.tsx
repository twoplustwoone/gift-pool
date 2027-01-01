/**
 * @vitest-environment jsdom
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps } from 'react';
import type * as ReactRouter from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The server's side of the conversation: each test says what state the
// fetcher is in, and re-renders to let the composer see it.
const fetcher = vi.hoisted(() => ({
  state: 'idle' as 'idle' | 'submitting',
  data: undefined as { ok?: boolean; error?: string } | undefined,
  submit: vi.fn(),
}));
vi.mock('react-router', async () => ({
  ...(await vi.importActual<typeof ReactRouter>('react-router')),
  useFetcher: () => ({ ...fetcher }),
}));

import { HintComposer } from './hint-composer.tsx';

beforeEach(() => {
  fetcher.state = 'idle';
  fetcher.data = undefined;
  fetcher.submit.mockReset();
});

function setup(props: Partial<ComponentProps<typeof HintComposer>> = {}) {
  const element = () => (
    <HintComposer
      exchangeId="x1"
      personFirstName="Agustin"
      sender={{ name: 'Nicolas Poste', username: 'nico' }}
      accepted
      secretForever={false}
      remainingToday={3}
      deliveryLabel="tomorrow morning"
      {...props}
    />
  );
  const { rerender } = render(element());
  const server = (next: Pick<typeof fetcher, 'state' | 'data'>) => {
    Object.assign(fetcher, next);
    rerender(element());
  };
  return { user: userEvent.setup(), server };
}

const open = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: 'Write your own' }));
const sendButton = () => screen.getByRole('button', { name: 'Send this hint' });

describe('<HintComposer />', () => {
  it('previews and sends the hint, then closes', async () => {
    const { user, server } = setup();
    await open(user);
    expect(screen.getByText(/arrives tomorrow morning/)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();

    await user.type(screen.getByLabelText('Your hint'), '  I met   your dog ');
    expect(screen.getByTestId('hint-preview')).toHaveTextContent(
      'I met your dog',
    );
    await user.click(sendButton());

    const [body] = fetcher.submit.mock.calls[0] as [FormData];
    expect(Object.fromEntries(body)).toEqual({
      intent: 'send-hint',
      exchangeId: 'x1',
      text: 'I met your dog',
    });

    // Still open while the answer is on its way, and a second tap does nothing.
    server({ state: 'submitting', data: undefined });
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();

    server({ state: 'idle', data: { ok: true } });
    expect(screen.queryByLabelText('Your hint')).not.toBeInTheDocument();
    // The next one starts from a blank box.
    await open(user);
    expect(screen.getByLabelText('Your hint')).toHaveValue('');
  });

  it('keeps the words when the server refuses them', async () => {
    const { user, server } = setup();
    await open(user);
    await user.type(screen.getByLabelText('Your hint'), 'A perfect rhyme');
    await user.click(sendButton());
    server({ state: 'idle', data: { error: 'Notes run until the reveal.' } });

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Notes run until the reveal.',
    );
    expect(screen.getByLabelText('Your hint')).toHaveValue('A perfect rhyme');
  });

  it('starts from an opener, and never overwrites what they wrote', async () => {
    const { user } = setup();
    await open(user);
    await user.click(screen.getByRole('button', { name: /^Two truths/ }));
    const box = screen.getByLabelText('Your hint');
    expect(box).toHaveValue('Two truths and a lie: ');
    // An opener on its own isn't a hint.
    expect(sendButton()).toBeDisabled();

    await user.type(box, 'I ski');
    expect(sendButton()).toBeEnabled();
    expect(
      screen.queryByRole('button', { name: /^A rhyme/ }),
    ).not.toBeInTheDocument();
  });

  it('warns about a hint that signs itself, without blocking it', async () => {
    const { user } = setup();
    await open(user);
    await user.type(screen.getByLabelText('Your hint'), 'Love, Nicolas');
    expect(screen.getByRole('status')).toHaveTextContent(/gives you away/);
    expect(sendButton()).toBeEnabled();
  });

  it('says whether they will ever find out who wrote it', async () => {
    const { user } = setup({ secretForever: true });
    await open(user);
    expect(
      screen.getByText(/never revealed, so Agustin won't find out/),
    ).toBeInTheDocument();
  });

  it('steps aside when they have asked for presets only', () => {
    setup({ accepted: false });
    expect(
      screen.getByText('Agustin would rather get preset notes and clues.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('closes the door once the allowance is gone', () => {
    setup({ remainingToday: 0 });
    expect(
      screen.getByRole('button', { name: 'Write your own' }),
    ).toBeDisabled();
  });
});
