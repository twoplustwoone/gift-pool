/**
 * The permanent "What's new" list. Entries never expire: they are the record
 * of what changed, shown on the What's new page.
 *
 * Temporary in-app hints about an entry live separately in
 * `announcement-registry.server.ts` and point back here by `changelogId`.
 * Deleting an expired announcement never touches its changelog entry.
 *
 * Client-safe: plain data, no server imports.
 */

export type ChangelogEntry = {
  /** Stable kebab-case id. Announcements reference it; never reuse one. */
  id: string;
  /** Ship date shown on the page, `YYYY-MM-DD`. */
  date: string;
  title: string;
  body: string;
  /** Where the feature lives, when there is one place to send someone. */
  link?: { label: string; to: string };
};

/**
 * Newest first. `date` is the day the change merged to main.
 * Write in sentence case, to "you", with the app's own labels.
 */
export const CHANGELOG_ENTRIES: readonly ChangelogEntry[] = [
  {
    id: 'written-hints',
    date: '2027-01-01',
    title: 'Write your own hints',
    body: 'In a gift exchange, send the person you drew a hint in your own words: a riddle, a rhyme, two truths and a lie. It arrives the next morning with no name on it. If you would rather get preset notes and clues only, turn hints off on the exchange page, or hide a single one.',
    link: { label: 'See your exchanges', to: '/exchanges' },
  },
  {
    id: 'item-received-not-wanted',
    date: '2026-11-29',
    title: 'Say why an item comes off your wishlist',
    body: 'When you remove an item, pick "Already got it" to move it to Past items, or "Don\'t want it anymore" to take it off. Anyone planning to give it hears about it after 5 minutes, so you have time to undo.',
    link: { label: 'Open your wishlist', to: '/wishlist' },
  },
  {
    id: 'repeatable-items',
    date: '2026-11-19',
    title: 'Multiples welcome',
    body: 'Turn on "Can be gifted more than once" for an item like a gift card. It never shows as claimed, so several friends can give it.',
    link: { label: 'Open your wishlist', to: '/wishlist' },
  },
  {
    id: 'gift-exchanges',
    date: '2026-09-09',
    title: 'Gift exchanges',
    body: "Draw names in a group, or with an invite link, so everyone gets one person to give to. Who has who stays secret until the reveal, or for good if the organizer chooses. While it runs, send short preset notes, give your giftee clues about who you are, and guess who drew you. Each group keeps an archive of the exchanges you've been part of there.",
    link: { label: 'See your exchanges', to: '/exchanges' },
  },
  {
    id: 'claimed-item-pool-picks',
    date: '2026-07-28',
    title: 'When a pool picks a claimed item',
    body: "If a pool picks an item someone already claimed, we ask them whether they're still getting it.",
  },
  {
    id: 'wishlist-organize',
    date: '2026-07-20',
    title: 'Organize your wishlist',
    body: 'Rearrange items and categories in one Organize mode, by dragging or with move buttons.',
    link: { label: 'Open your wishlist', to: '/wishlist' },
  },
  {
    id: 'home-and-pool-redesign',
    date: '2026-07-19',
    title: 'Home and pool page redesign',
    body: 'Home shows your next few things to do. Pools go through five stages: Collect ideas, Choose the gift, Buy the gift, Deliver it and Complete.',
  },
  {
    id: 'pool-direct-invitations',
    date: '2026-07-14',
    title: 'Invite people straight into a pool',
    body: 'Pool managers can invite group members or friends to a pool directly, without sharing a link.',
  },
  {
    id: 'pool-manager-reminders',
    date: '2026-07-14',
    title: 'Reminders from pool managers',
    body: 'Pool managers can send a reminder to people who still need to vote, chip in, buy or deliver.',
  },
  {
    id: 'pool-updates-settings',
    date: '2026-07-14',
    title: 'Pool updates and per-group settings',
    body: 'Get notified about important pool updates, and set each group or pool to All activity, Important only, or Muted.',
    link: {
      label: 'Notification settings',
      to: '/settings/profile/notifications',
    },
  },
  {
    id: 'birthday-reminders',
    date: '2026-07-13',
    title: 'Birthday reminders',
    body: "We remind you a week before the birthday of a friend, or a group member who shares their birthday with the group. It's in the app by default; turn on email in notification settings.",
    link: {
      label: 'Notification settings',
      to: '/settings/profile/notifications',
    },
  },
  {
    id: 'friend-pages',
    date: '2026-07-03',
    title: 'A page for each friend',
    body: "A friend's page shows their upcoming occasions, your private gift ideas and notes about them, and a way to start planning.",
  },
  {
    id: 'push-notifications',
    date: '2026-06-16',
    title: 'Notifications on your phone',
    body: "Turn on push notifications to hear about friend requests and pool updates when Gift Pool isn't open.",
    link: {
      label: 'Notification settings',
      to: '/settings/profile/notifications',
    },
  },
  {
    id: 'link-enrichment',
    date: '2026-06-11',
    title: 'Paste a link, get a complete item',
    body: "Paste a product link and the title, price and photo fill in when the store's page allows it.",
    link: { label: 'Add an item', to: '/wishlist?add=1' },
  },
  {
    id: 'feedback',
    date: '2026-05-31',
    title: 'Send us feedback',
    body: 'Report a bug or suggest an idea from anywhere in the app.',
    link: { label: 'Send feedback', to: '/support' },
  },
  {
    id: 'group-overviews',
    date: '2026-04-16',
    title: 'Group overviews',
    body: "Each group has an overview of what needs doing, active pools, upcoming birthdays and past gifts. A pool is hidden from the person it's for.",
    link: { label: 'See your groups', to: '/groups' },
  },
  {
    id: 'wishlist-visibility',
    date: '2026-04-13',
    title: 'Choose who sees your wishlist',
    body: 'Show your wishlist to friends, friends of friends, or everyone, and pin a note to the top of it.',
    link: { label: 'Privacy settings', to: '/settings/profile' },
  },
  {
    id: 'list-links',
    date: '2026-04-13',
    title: 'List links',
    body: 'Add a link to a list you keep somewhere else, like an Amazon wishlist or a Steam list. Friends open it from your wishlist.',
    link: { label: 'Open your wishlist', to: '/wishlist' },
  },
];
