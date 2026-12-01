import { useEffect, useId, useRef, useState } from 'react';
import { LuSparkles, LuX } from 'react-icons/lu';
import { Link } from 'react-router';
import { Button } from '#app/components/ui/button.tsx';
import {
  type ActiveAnnouncement,
  type AnnouncementInteraction,
} from '#app/utils/announcements.ts';
import { cn } from '#app/utils/misc.tsx';

/**
 * Tells the server what the user did with an announcement. A plain fetch, not
 * a fetcher, so it never revalidates the page, and `keepalive` so a click on
 * the link still lands while the page navigates away. Failures are silent:
 * the worst case is the hint showing once more on another visit.
 */
export function reportAnnouncementInteraction(
  announcementId: string,
  interaction: AnnouncementInteraction,
) {
  void fetch('/api/announcements', {
    method: 'POST',
    body: new URLSearchParams({ announcementId, interaction }),
    keepalive: true,
  }).catch(() => {});
}

type AnnouncementHintProps = {
  announcement: ActiveAnnouncement;
  onDismiss: () => void;
  onCtaClick: () => void;
  className?: string;
};

/** The inline "New" card. Presentational; AnnouncementSlot owns behaviour. */
export const AnnouncementHint = ({
  announcement,
  onDismiss,
  onCtaClick,
  className,
}: AnnouncementHintProps) => {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      data-testid="announcement-hint"
      className={cn(
        'relative flex flex-col gap-0.5 rounded-xl border bg-card py-3 pl-4 pr-12 text-card-foreground shadow-sm',
        className,
      )}
    >
      <span className="inline-flex w-fit items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-primary">
        <LuSparkles className="h-3 w-3" aria-hidden />
        New
      </span>
      <h2 id={titleId} className="mt-1.5 text-sm font-bold">
        {announcement.title}
      </h2>
      <p className="text-sm text-muted-foreground">{announcement.body}</p>
      {announcement.cta ? (
        <div className="-ml-3 mt-0.5">
          <Button asChild variant="link" size="sm">
            <Link to={announcement.cta.to} onClick={onCtaClick}>
              {announcement.cta.label}
            </Link>
          </Button>
        </div>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Dismiss"
        className="absolute right-0.5 top-0.5 h-11 w-11"
        onClick={onDismiss}
      >
        <LuX className="h-4 w-4" aria-hidden />
      </Button>
    </section>
  );
};

/**
 * Hosts a page's announcement. Renders nothing when there is none, so a page
 * keeps this slot permanently and removing an announcement never touches it.
 *
 * Showing the hint retires it on the server, after which the page's loader
 * stops returning it. The slot keeps the first announcement it rendered for
 * as long as it is mounted, so a revalidation after some other action on the
 * page doesn't make the hint vanish mid-visit.
 */
export const AnnouncementSlot = ({
  announcement,
  hidden = false,
  className,
}: {
  announcement: ActiveAnnouncement | null;
  /**
   * Hide without unmounting, so the slot keeps its announcement while the
   * page shows something else. A hidden slot reports nothing: the hint only
   * counts as seen once it is on screen.
   */
  hidden?: boolean;
  className?: string;
}) => {
  const [shown, setShown] = useState(announcement);
  const [dismissed, setDismissed] = useState(false);
  const reportedId = useRef<string | null>(null);

  useEffect(() => {
    if (!shown && announcement) setShown(announcement);
  }, [announcement, shown]);

  useEffect(() => {
    if (!shown || hidden || reportedId.current === shown.id) return;
    reportedId.current = shown.id;
    reportAnnouncementInteraction(shown.id, 'seen');
  }, [shown, hidden]);

  if (!shown || dismissed || hidden) return null;
  return (
    <AnnouncementHint
      announcement={shown}
      className={className}
      onDismiss={() => {
        setDismissed(true);
        reportAnnouncementInteraction(shown.id, 'dismissed');
      }}
      onCtaClick={() => {
        setDismissed(true);
        reportAnnouncementInteraction(shown.id, 'cta_clicked');
      }}
    />
  );
};
