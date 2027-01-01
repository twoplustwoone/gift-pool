import { SwitchRow } from '#app/components/ui/switch.tsx';
import {
  type NoteThreads,
  type NoteView,
} from '#app/utils/exchanges.server.ts';
import { cn } from '#app/utils/misc.tsx';

// Two threads, never merged (board §7). Within one, your notes sit right and
// teal; theirs sit left and unattributed, because knowing which of five people
// wrote it is the whole game.
function Bubble({
  note,
  onSetHintHidden,
  hintPending,
}: {
  note: NoteView;
  onSetHintHidden?: (noteId: string, hidden: boolean) => void;
  hintPending?: boolean;
}) {
  const named = note.from?.name ?? note.from?.username ?? null;
  // Only words somebody else typed can be hidden; presets are ours.
  const canHide = note.kind === 'HINT' && !note.mine && onSetHintHidden;
  return (
    <li
      className={cn('flex', note.mine ? 'justify-end' : 'justify-start')}
      data-testid={note.mine ? 'note-mine' : 'note-theirs'}
    >
      <div className="max-w-[85%] space-y-1">
        <p
          className={cn(
            // A written hint can hold line breaks and one very long word.
            // `anywhere`, not `break-words`: only `anywhere` lets the grid
            // column shrink, so a long word can't widen the whole page.
            'whitespace-pre-line rounded-2xl px-3 py-2 text-sm [overflow-wrap:anywhere]',
            note.mine
              ? 'bg-pool/15 text-foreground'
              : 'bg-muted text-foreground',
            note.pending && 'opacity-70',
            note.hidden && 'italic text-muted-foreground',
          )}
        >
          {note.hidden ? 'You hid this hint.' : note.text}
        </p>
        <p
          className={cn(
            'text-xs text-muted-foreground',
            note.mine ? 'text-right' : 'text-left',
          )}
        >
          {named ? `${named} · ` : null}
          {note.pending ? `Sending · ${note.when.toLowerCase()}` : note.when}
        </p>
        {canHide ? (
          <button
            type="button"
            disabled={hintPending}
            onClick={() => onSetHintHidden(note.id, !note.hidden)}
            className="-ml-2 inline-flex min-h-11 items-center rounded-md px-2 text-xs font-medium text-muted-foreground underline-offset-4 outline-none ring-ring hover:underline focus-visible:ring-2 disabled:opacity-50"
          >
            {note.hidden ? 'Show hint' : 'Hide hint'}
          </button>
        ) : null}
      </div>
    </li>
  );
}

function Thread({
  title,
  notes,
  countLabel,
  empty,
  action,
  onSetHintHidden,
  hintPending,
}: {
  title: string;
  notes: NoteView[];
  countLabel?: string;
  empty: { title: string; body: string };
  action?: React.ReactNode;
  onSetHintHidden?: (noteId: string, hidden: boolean) => void;
  hintPending?: boolean;
}) {
  return (
    <section className="rounded-2xl border p-4" aria-label={title}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{title}</h3>
        {countLabel ? (
          <span className="text-xs text-muted-foreground">{countLabel}</span>
        ) : null}
      </div>
      {notes.length === 0 ? (
        <div className="mt-3 space-y-1">
          <p className="text-sm font-medium text-foreground">{empty.title}</p>
          <p className="text-xs text-muted-foreground">{empty.body}</p>
        </div>
      ) : (
        <ul className="mt-3 space-y-3">
          {notes.map((note) => (
            <Bubble
              key={note.id}
              note={note}
              onSetHintHidden={onSetHintHidden}
              hintPending={hintPending}
            />
          ))}
        </ul>
      )}
      {action ? <div className="mt-4">{action}</div> : null}
    </section>
  );
}

export function NotesThreads({
  threads,
  personFirstName,
  replyAction,
  sendAction,
  onSetHintHidden,
  onSetWrittenHints,
  acceptWrittenHints = threads.youAcceptWrittenHints,
  hintPending = false,
}: {
  threads: NoteThreads;
  personFirstName: string;
  replyAction?: React.ReactNode;
  sendAction?: React.ReactNode;
  onSetHintHidden?: (noteId: string, hidden: boolean) => void;
  onSetWrittenHints?: (accepted: boolean) => void;
  /** The switch's position, when a change is still on its way. */
  acceptWrittenHints?: boolean;
  hintPending?: boolean;
}) {
  const countLabel = (notes: NoteView[]) => {
    const delivered = notes.filter((n) => !n.pending).length;
    if (delivered === 0) return undefined;
    return delivered === 1 ? '1 note' : `${delivered} notes`;
  };

  return (
    // `id` is the landing point for a note notification's deep link — see
    // the hash handling in root.tsx.
    <div id="notes" className="space-y-4" data-testid="notes-threads">
      <Thread
        title="From your secret gifter"
        notes={threads.fromYourGifter}
        countLabel={countLabel(threads.fromYourGifter)}
        empty={{
          title: 'Nothing yet',
          body: "Whoever has you might send a note or a clue. If they don't, that's a clue too.",
        }}
        onSetHintHidden={onSetHintHidden}
        hintPending={hintPending}
        action={
          <>
            {replyAction}
            {onSetWrittenHints ? (
              <SwitchRow
                id="written-hints"
                className="mt-3 border-t pt-3"
                title="Hints in their own words"
                description="Turn this off to get preset notes and clues only. Your gifter will see that you did."
                checked={acceptWrittenHints}
                disabled={hintPending}
                onCheckedChange={onSetWrittenHints}
              />
            ) : null}
          </>
        }
      />
      <Thread
        title={`To ${personFirstName}`}
        notes={threads.toYourPerson}
        countLabel={countLabel(threads.toYourPerson)}
        empty={{
          title: 'Nothing sent yet',
          body: `${personFirstName} won't know it's you — notes arrive the next morning with everyone else's.`,
        }}
        action={sendAction}
      />
    </div>
  );
}
