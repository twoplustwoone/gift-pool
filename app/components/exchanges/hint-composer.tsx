import { useEffect, useId, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { Button } from '#app/components/ui/button.tsx';
import { Label } from '#app/components/ui/label.tsx';
import {
  ResponsiveDialog,
  ResponsiveDialogClose,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
} from '#app/components/ui/responsive-dialog.tsx';
import { Textarea } from '#app/components/ui/textarea.tsx';
import { EXCHANGE_INTENT } from '#app/utils/exchange-intents.ts';
import {
  HINT_MAX_LENGTH,
  HINT_OPENERS,
  hintNamesSender,
  hintProblem,
  NOTE_DAILY_ALLOWANCE,
  normaliseHint,
} from '#app/utils/exchange-notes.ts';

// The one place a gifter uses their own words. Unlike the preset sheets it
// stays open until the server has answered: a preset is one tap to pick again,
// but a refused rhyme would be gone.
export function HintComposer({
  exchangeId,
  personFirstName,
  sender,
  accepted,
  secretForever,
  remainingToday,
  deliveryLabel,
}: Readonly<{
  exchangeId: string;
  personFirstName: string;
  /** Only used to warn about a hint that signs itself. */
  sender: { name: string | null; username: string };
  /** False once the person they drew has asked for presets only. */
  accepted: boolean;
  secretForever: boolean;
  remainingToday: number;
  deliveryLabel: string;
}>) {
  const fetcher = useFetcher<{ ok?: boolean; error?: string }>();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  // A refusal belongs to the attempt that caused it, not to the next time the
  // sheet is opened.
  const [showError, setShowError] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();
  const helpId = useId();

  const pending = fetcher.state !== 'idle';
  const error = !pending && showError ? fetcher.data?.error : undefined;

  useEffect(() => {
    if (fetcher.state !== 'idle' || !fetcher.data?.ok) return;
    setOpen(false);
    setDraft('');
  }, [fetcher.state, fetcher.data]);

  const text = normaliseHint(draft);
  // An opener on its own isn't a hint yet.
  const untouched =
    text === '' || HINT_OPENERS.some((o) => normaliseHint(o) === text);
  const canSend =
    !untouched && hintProblem(text) === null && remainingToday > 0 && !pending;

  if (!accepted) {
    return (
      <p className="w-full text-xs text-muted-foreground">
        {personFirstName} would rather get preset notes and clues.
      </p>
    );
  }

  const startWith = (opener: string) => {
    setDraft(opener);
    inputRef.current?.focus();
  };

  const send = () => {
    if (!canSend) return;
    setShowError(true);
    const body = new FormData();
    body.set('intent', EXCHANGE_INTENT.SendHint);
    body.set('exchangeId', exchangeId);
    body.set('text', text);
    void fetcher.submit(body, { method: 'post' });
  };

  const onOpenChange = (next: boolean) => {
    if (!next && pending) return;
    setShowError(false);
    setOpen(next);
  };

  return (
    <>
      <Button
        type="button"
        variant="outline"
        onClick={() => onOpenChange(true)}
        disabled={remainingToday <= 0}
      >
        Write your own
      </Button>

      <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
        <ResponsiveDialogContent className="sm:max-w-md">
          <ResponsiveDialogHeader>
            <ResponsiveDialogTitle>
              Write {personFirstName} a hint
            </ResponsiveDialogTitle>
            <ResponsiveDialogDescription>
              It arrives {deliveryLabel} with no name on it. How much you give
              away is up to you.
            </ResponsiveDialogDescription>
          </ResponsiveDialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor={inputId}>Your hint</Label>
              <Textarea
                id={inputId}
                ref={inputRef}
                rows={3}
                value={draft}
                maxLength={HINT_MAX_LENGTH}
                disabled={pending}
                aria-describedby={helpId}
                onChange={(event) => setDraft(event.target.value)}
              />
              <p id={helpId} className="text-xs text-muted-foreground">
                {draft.length} of {HINT_MAX_LENGTH} characters
              </p>
            </div>

            {/* Starters give way to the preview once there is something to
                preview, so they can never replace what somebody wrote. */}
            {untouched ? (
              <div
                role="group"
                aria-label="Ways to start"
                className="flex flex-wrap gap-2"
              >
                {HINT_OPENERS.map((opener) => (
                  <Button
                    key={opener}
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="min-h-11 sm:min-h-9"
                    disabled={pending}
                    onClick={() => startWith(opener)}
                  >
                    {opener.trim().replace(/[:,]$/, '')}…
                  </Button>
                ))}
              </div>
            ) : (
              <div className="space-y-1" data-testid="hint-preview">
                <p className="text-xs text-muted-foreground">
                  What {personFirstName} will read
                </p>
                <p className="w-fit max-w-full whitespace-pre-line rounded-2xl bg-muted px-3 py-2 text-sm text-foreground [overflow-wrap:anywhere]">
                  {text}
                </p>
              </div>
            )}

            <div role="status" aria-live="polite">
              {hintNamesSender(text, sender) ? (
                <p className="text-sm text-warning">
                  Your name is in there, so this one gives you away. You can
                  still send it.
                </p>
              ) : null}
            </div>

            {error ? (
              <p role="alert" className="text-sm text-foreground-destructive">
                {error}
              </p>
            ) : null}

            <p className="text-xs text-muted-foreground">
              {secretForever
                ? `This exchange is never revealed, so ${personFirstName} won't find out who wrote it. Keep it kind.`
                : `${personFirstName} finds out who had them at the reveal, so they'll know this was you.`}
            </p>
            <p className="text-xs text-muted-foreground">
              {remainingToday} of {NOTE_DAILY_ALLOWANCE} notes left today. Hints
              count towards them.
            </p>
          </div>

          <ResponsiveDialogFooter className="gap-2">
            <ResponsiveDialogClose asChild>
              <Button type="button" variant="outline" disabled={pending}>
                Cancel
              </Button>
            </ResponsiveDialogClose>
            <Button type="button" disabled={!canSend} onClick={send}>
              {pending ? 'Sending…' : 'Send this hint'}
            </Button>
          </ResponsiveDialogFooter>
        </ResponsiveDialogContent>
      </ResponsiveDialog>
    </>
  );
}
