import { LuArrowRight, LuSparkles } from 'react-icons/lu';
import { Link, type MetaFunction } from 'react-router';
import { PageHeader } from '#app/components/page-header.tsx';
import { PageShell } from '#app/components/page-shell.tsx';
import { EmptyState } from '#app/components/ui/empty-state.tsx';
import {
  CHANGELOG_ENTRIES,
  type ChangelogEntry,
} from '#app/utils/changelog.ts';
import { formatCalendarDate } from '#app/utils/dates.ts';

export const meta: MetaFunction = () => [{ title: "What's new | GiftPool" }];

/**
 * The permanent changelog. Static content from changelog.ts, so there's no
 * loader and it works signed out too. The entry point is the avatar menu;
 * there is deliberately no unread dot anywhere.
 */
export const WhatsNewPage = ({
  entries,
}: {
  entries: readonly ChangelogEntry[];
}) => (
  <div className="flex min-h-full flex-col">
    <PageHeader
      variant="section"
      icon={<LuSparkles className="text-primary" />}
      title="What's new"
      contentWidth="narrow"
    />
    <PageShell width="narrow" className="flex flex-col gap-3 py-6">
      <p className="text-sm text-muted-foreground">
        Recent changes to Gift Pool, newest first.
      </p>
      {entries.length === 0 ? (
        <div className="rounded-md bg-card shadow-sm">
          <EmptyState
            title="Nothing new yet"
            description="When Gift Pool changes, you'll see it here."
          />
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
          <ol
            aria-label="Changes, newest first"
            className="-mb-px flex flex-col"
          >
            {entries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-col gap-1 border-b border-subcard-border p-4 sm:grid sm:grid-cols-[8rem_minmax(0,1fr)] sm:gap-x-6 sm:px-6 sm:py-5"
              >
                <time
                  dateTime={entry.date}
                  className="text-xs font-semibold text-muted-foreground sm:pt-1"
                >
                  {formatCalendarDate(entry.date)}
                </time>
                <div className="flex flex-col gap-1">
                  <h2 className="text-base font-bold">{entry.title}</h2>
                  <p className="text-sm text-muted-foreground">{entry.body}</p>
                  {entry.link ? (
                    <Link
                      to={entry.link.to}
                      className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-semibold text-primary hover:underline sm:min-h-0 sm:pt-1"
                    >
                      {entry.link.label}
                      <LuArrowRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </PageShell>
  </div>
);

export default function WhatsNew() {
  return <WhatsNewPage entries={CHANGELOG_ENTRIES} />;
}
