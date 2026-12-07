/**
 * @vitest-environment jsdom
 */
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));
vi.mock('@sentry/react-router', () => ({ captureException }));

const SCRIPT_SELECTOR = 'script[src^="https://challenges.cloudflare.com/"]';

// The script loader caches its promise at module level, so each test gets a
// fresh module.
async function loadWidget() {
  vi.resetModules();
  return (await import('./turnstile-widget.tsx')).TurnstileWidget;
}

function fakeTurnstile() {
  return {
    render: vi.fn(() => 'widget-1'),
    reset: vi.fn(),
    remove: vi.fn(),
  };
}

beforeEach(() => {
  globalThis.ENV = { TURNSTILE_SITE_KEY: 'site-key' } as typeof ENV;
});

afterEach(() => {
  delete window.turnstile;
  document.head.querySelectorAll(SCRIPT_SELECTOR).forEach((s) => s.remove());
});

describe('TurnstileWidget', () => {
  it('renders nothing and loads nothing while Turnstile is disabled', async () => {
    globalThis.ENV = {} as typeof ENV;
    const TurnstileWidget = await loadWidget();

    const { container } = render(<TurnstileWidget action="feedback" />);

    expect(container).toBeEmptyDOMElement();
    expect(document.head.querySelector(SCRIPT_SELECTOR)).toBeNull();
  });

  it('loads the script once, then renders the widget for the action', async () => {
    const TurnstileWidget = await loadWidget();
    const { container } = render(<TurnstileWidget action="feedback" />);

    const script =
      document.head.querySelector<HTMLScriptElement>(SCRIPT_SELECTOR);
    expect(script?.src).toContain('render=explicit');

    const turnstile = fakeTurnstile();
    window.turnstile = turnstile;
    script!.dispatchEvent(new Event('load'));

    await waitFor(() => expect(turnstile.render).toHaveBeenCalledTimes(1));
    expect(turnstile.render).toHaveBeenCalledWith(container.firstChild, {
      sitekey: 'site-key',
      action: 'feedback',
      size: 'flexible',
    });
  });

  it('resets for a fresh token when the reset signal changes, and not before', async () => {
    const turnstile = fakeTurnstile();
    window.turnstile = turnstile;
    const TurnstileWidget = await loadWidget();

    const { rerender } = render(<TurnstileWidget action="feedback" />);
    await waitFor(() => expect(turnstile.render).toHaveBeenCalled());
    expect(turnstile.reset).not.toHaveBeenCalled();

    rerender(
      <TurnstileWidget action="feedback" resetSignal={{ attempt: 1 }} />,
    );
    expect(turnstile.reset).toHaveBeenCalledWith('widget-1');

    rerender(
      <TurnstileWidget action="feedback" resetSignal={{ attempt: 2 }} />,
    );
    expect(turnstile.reset).toHaveBeenCalledTimes(2);
  });

  it('removes the widget on unmount', async () => {
    const turnstile = fakeTurnstile();
    window.turnstile = turnstile;
    const TurnstileWidget = await loadWidget();

    const { unmount } = render(<TurnstileWidget action="feedback" />);
    await waitFor(() => expect(turnstile.render).toHaveBeenCalled());
    unmount();

    expect(turnstile.remove).toHaveBeenCalledWith('widget-1');
  });

  it('reports a script that fails to load and allows a later retry', async () => {
    const TurnstileWidget = await loadWidget();
    const first = render(<TurnstileWidget action="feedback" />);

    document.head
      .querySelector(SCRIPT_SELECTOR)!
      .dispatchEvent(new Event('error'));

    await waitFor(() => expect(captureException).toHaveBeenCalled());
    expect(document.head.querySelector(SCRIPT_SELECTOR)).toBeNull();

    first.unmount();
    render(<TurnstileWidget action="feedback" />);
    expect(document.head.querySelector(SCRIPT_SELECTOR)).not.toBeNull();
  });
});
