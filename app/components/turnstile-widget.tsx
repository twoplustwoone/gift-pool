import { captureException } from '@sentry/react-router';
import { useEffect, useRef } from 'react';

type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: { sitekey: string; action: string; size?: 'flexible' },
  ) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error('Turnstile loaded without its API'));
    script.onerror = () => {
      scriptPromise = null;
      script.remove();
      reject(new Error('Turnstile script failed to load'));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/**
 * Cloudflare Turnstile inside a form: writes `cf-turnstile-response` into the
 * enclosing form. Renders nothing while Turnstile is disabled (no site key).
 *
 * Tokens are single-use, so a form that stays on the page after a failed
 * submit must pass a new `resetSignal` (e.g. the fetcher's data) to get a
 * fresh token before the retry.
 */
export const TurnstileWidget = ({
  action,
  resetSignal,
}: {
  action: string;
  resetSignal?: unknown;
}) => {
  const siteKey = globalThis.ENV?.TURNSTILE_SITE_KEY;
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!siteKey || !container) return;
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled) return;
        widgetIdRef.current = turnstile.render(container, {
          sitekey: siteKey,
          action,
          size: 'flexible',
        });
      })
      .catch((error: unknown) => {
        // The submit still goes out without a token and the server answers
        // with a form error, so the user is told; this is for us.
        captureException(error);
      });
    return () => {
      cancelled = true;
      if (widgetIdRef.current) window.turnstile?.remove(widgetIdRef.current);
      widgetIdRef.current = null;
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (resetSignal === undefined || !widgetIdRef.current) return;
    window.turnstile?.reset(widgetIdRef.current);
  }, [resetSignal]);

  if (!siteKey) return null;
  return <div ref={containerRef} />;
};
