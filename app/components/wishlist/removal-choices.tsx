import { type IconType } from 'react-icons';
import { LuArchive, LuListMinus } from 'react-icons/lu';

import {
  ResponsiveDialog as Dialog,
  ResponsiveDialogContent as DialogContent,
  ResponsiveDialogDescription as DialogDescription,
  ResponsiveDialogHeader as DialogHeader,
  ResponsiveDialogTitle as DialogTitle,
} from '#app/components/ui/responsive-dialog.tsx';
import { type OwnerItemChange } from '#app/utils/wishlist.ts';

export type RemovalChoice = Extract<OwnerItemChange, 'RECEIVED' | 'NOT_WANTED'>;

// Asked about every item, claimed or not: a question shown only on claimed
// items would tell the owner someone had claimed it.
const CHOICES: ReadonlyArray<{
  change: RemovalChoice;
  label: string;
  description: string;
  Icon: IconType;
}> = [
  {
    change: 'RECEIVED',
    label: 'Already got it',
    description: 'It moves to Past items. You can put it back anytime.',
    Icon: LuArchive,
  },
  {
    change: 'NOT_WANTED',
    label: "Don't want it anymore",
    description: 'It comes off your wishlist.',
    Icon: LuListMinus,
  },
];

/** The two reasons an item comes off a wishlist. Each commits on tap. */
export const RemovalChoices = ({
  onChoose,
}: {
  onChoose: (change: RemovalChoice) => void;
}) => (
  <div className="flex flex-col gap-2">
    {CHOICES.map(({ change, label, description, Icon }) => (
      <button
        key={change}
        type="button"
        className="flex min-h-11 w-full items-start gap-3 rounded-lg border border-border bg-card px-3 py-3 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => onChoose(change)}
      >
        <Icon
          className="mt-0.5 h-5 w-5 flex-shrink-0 text-muted-foreground"
          aria-hidden
        />
        <span className="flex flex-col gap-0.5">
          <span className="text-sm font-medium text-foreground">{label}</span>
          <span className="text-xs text-muted-foreground">{description}</span>
        </span>
      </button>
    ))}
  </div>
);

/** The row menu's "Remove from wishlist…": a sheet on mobile, a dialog on desktop. */
export const RemoveItemDialog = ({
  itemTitle,
  open,
  onOpenChange,
  onChoose,
}: {
  itemTitle: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChoose: (change: RemovalChoice) => void;
}) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-[425px]">
      <DialogHeader>
        <DialogTitle>Why is it coming off your wishlist?</DialogTitle>
        <DialogDescription>{itemTitle}</DialogDescription>
      </DialogHeader>
      <RemovalChoices
        onChoose={(change) => {
          onOpenChange(false);
          onChoose(change);
        }}
      />
    </DialogContent>
  </Dialog>
);
