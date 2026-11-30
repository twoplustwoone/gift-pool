import { LuTriangleAlert } from 'react-icons/lu';
import { type OwnerRemoval } from '#app/utils/wishlist.ts';

const COPY: Record<
  OwnerRemoval,
  { badge: (name: string) => string; body: (name: string) => string }
> = {
  RECEIVED: {
    badge: (name) => `${name} has it`,
    body: (name) => `${name} already has this, so someone may have given it.`,
  },
  NOT_WANTED: {
    badge: (name) => `${name} removed it`,
    body: (name) => `${name} took this off their wishlist.`,
  },
};

/**
 * Tells the people planning a gift that its wishlist item came off the
 * recipient's list. Wishlist changes never touch the pool, so on an idea that
 * is still open the note also says the group decides what happens to it.
 */
export const OwnerRemovalBadge = ({
  removal,
  recipientLabel,
}: {
  removal: OwnerRemoval;
  recipientLabel: string;
}) => (
  <span
    className="inline-flex items-center gap-1 rounded-full border border-warning/30 bg-warning-muted px-2.5 py-0.5 text-xs font-medium text-warning"
    data-testid="owner-removal-badge"
  >
    <LuTriangleAlert size={11} aria-hidden />
    {COPY[removal].badge(recipientLabel)}
  </span>
);

export const OwnerRemovalBody = ({
  removal,
  recipientLabel,
  stillAnIdea,
}: {
  removal: OwnerRemoval;
  recipientLabel: string;
  stillAnIdea: boolean;
}) => (
  <p className="text-xs text-muted-foreground" data-testid="owner-removal-body">
    {COPY[removal].body(recipientLabel)}
    {stillAnIdea ? ' It stays an idea until the group removes it.' : null}
  </p>
);
