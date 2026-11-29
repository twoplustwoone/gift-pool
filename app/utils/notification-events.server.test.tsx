/**
 * @vitest-environment node
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_TYPES,
  type NotificationIntent,
} from '#app/utils/notification-catalog.ts';

vi.mock('#app/utils/app-url.server.ts', () => ({
  buildAppUrl: (path: string) => `https://giftpool.example${path}`,
}));

const createPreferenceToken = vi.fn();
const queueLogEvent = vi.fn();

vi.mock('#app/utils/analytics.server.ts', () => ({
  queueLogEvent: (...args: Array<unknown>) => queueLogEvent(...args),
}));

vi.mock('#app/utils/notification-preference-token.server.ts', () => ({
  createPreferenceToken: (...args: Array<unknown>) =>
    createPreferenceToken(...args),
  getPreferenceManagementUrl: (token: string) =>
    `https://giftpool.example/settings/profile/notifications?token=${token}`,
}));

import {
  getNotificationOccurrenceKey,
  recordNotificationDelivery,
  renderNotificationChannel,
} from './notification-events.server.tsx';

const base = {
  userId: 'member-1',
  context: { kind: 'POOL' as const, poolId: 'pool-1' },
  sourceIdentifier: 'pool-event-1',
};

const poolCases = [
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_VOTE_STARTED,
      payload: {
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        actorUserId: 'actor-1',
      },
    },
    messageKey: 'notifications.poolVoteStarted.message',
    message: 'Voting has started in Taylor birthday',
    pushTitle: 'Voting started',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_GIFT_CHOSEN,
      payload: {
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        actorUserId: 'actor-1',
        chosenIdeaName: 'Record player',
      },
    },
    messageKey: 'notifications.poolGiftChosen.message',
    message: 'Record player was chosen for Taylor birthday',
    pushTitle: 'Gift chosen',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_CANCELLED,
      payload: {
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        actorUserId: 'actor-1',
      },
    },
    messageKey: 'notifications.poolCancelled.message',
    message: 'Taylor birthday was cancelled',
    pushTitle: 'Pool cancelled',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_PURCHASER_ASSIGNED,
      payload: {
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        actorUserId: 'actor-1',
      },
    },
    messageKey: 'notifications.poolPurchaserAssigned.message',
    message: "You're the purchaser for Taylor birthday",
    pushTitle: 'Purchase assignment',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_DELIVERER_ASSIGNED,
      payload: {
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        actorUserId: 'actor-1',
      },
    },
    messageKey: 'notifications.poolDelivererAssigned.message',
    message: "You're delivering the gift for Taylor birthday",
    pushTitle: 'Delivery assignment',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_CONTRIBUTION_REMINDER,
      payload: {
        nudgeId: 'nudge-1',
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        senderUserId: 'manager-1',
        senderDisplayName: 'Wade Wilson',
      },
    },
    messageKey: 'notifications.poolContributionReminder.message',
    message:
      'Wade Wilson reminded you to set your contribution in Taylor birthday',
    pushTitle: 'Contribution reminder',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_VOTE_REMINDER,
      payload: {
        nudgeId: 'nudge-1',
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        senderUserId: 'manager-1',
        senderDisplayName: 'Wade Wilson',
      },
    },
    messageKey: 'notifications.poolVoteReminder.message',
    message: 'Wade Wilson reminded you to vote in Taylor birthday',
    pushTitle: 'Voting reminder',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_PURCHASE_REMINDER,
      payload: {
        nudgeId: 'nudge-1',
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        senderUserId: 'manager-1',
        senderDisplayName: 'Wade Wilson',
      },
    },
    messageKey: 'notifications.poolPurchaseReminder.message',
    message: 'Wade Wilson reminded you to buy the gift for Taylor birthday',
    pushTitle: 'Purchase reminder',
  },
  {
    intent: {
      ...base,
      type: NOTIFICATION_TYPES.POOL_DELIVERY_REMINDER,
      payload: {
        nudgeId: 'nudge-1',
        poolId: 'pool-1',
        poolTitle: 'Taylor birthday',
        senderUserId: 'manager-1',
        senderDisplayName: 'Wade Wilson',
      },
    },
    messageKey: 'notifications.poolDeliveryReminder.message',
    message: 'Wade Wilson reminded you to deliver the gift for Taylor birthday',
    pushTitle: 'Delivery reminder',
  },
] as const satisfies ReadonlyArray<{
  intent: NotificationIntent;
  messageKey: string;
  message: string;
  pushTitle: string;
}>;

describe('pool activity notification rendering', () => {
  beforeEach(() => {
    createPreferenceToken.mockResolvedValue('preference-token');
    queueLogEvent.mockReset();
  });

  it('renders every pool event for the bell and web push', async () => {
    for (const { intent, messageKey, message, pushTitle } of poolCases) {
      const inApp = await renderNotificationChannel(
        intent,
        NOTIFICATION_CHANNELS.IN_APP,
      );
      expect(inApp).toMatchObject({
        messageKey,
        targetUrl: '/pools/pool-1',
        metadata: JSON.stringify({
          poolId: 'pool-1',
          ...('nudgeId' in intent.payload
            ? { organizerNudgeId: intent.payload.nudgeId }
            : {}),
        }),
      });

      const push = await renderNotificationChannel(
        intent,
        NOTIFICATION_CHANNELS.WEB_PUSH,
      );
      expect(push).toEqual({
        title: pushTitle,
        body: message,
        url: '/pools/pool-1',
        tag: 'pool-event-1',
      });
    }
  });

  it('renders the opt-in email with its pool and preference links', async () => {
    const message = await renderNotificationChannel(
      poolCases[1].intent,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const markup = renderToStaticMarkup(message.react);

    expect(message.subject).toBe(
      'Record player was chosen for Taylor birthday on GiftPool',
    );
    expect(markup).toContain('Open pool');
    expect(markup).toContain('https://giftpool.example/pools/pool-1');
    expect(markup).toContain('Manage notification preferences');
    expect(markup).toContain('preference-token');
  });

  it('requires callers to provide a stable pool occurrence identifier', () => {
    const { sourceIdentifier: _sourceIdentifier, ...withoutSource } =
      poolCases[0].intent;

    expect(() => getNotificationOccurrenceKey(withoutSource)).toThrow(
      'POOL_VOTE_STARTED requires a sourceIdentifier',
    );
  });

  it('records actual organizer-reminder delivery without recipient-list analytics', () => {
    const intent = poolCases[6].intent;
    recordNotificationDelivery(intent, [NOTIFICATION_CHANNELS.IN_APP]);

    expect(queueLogEvent).toHaveBeenCalledWith({
      name: 'organizer_reminder_sent',
      source: 'server',
      userId: intent.userId,
      properties: {
        notificationType: NOTIFICATION_TYPES.POOL_VOTE_REMINDER,
        poolId: 'pool-1',
        organizerNudgeId: 'nudge-1',
        channels: [NOTIFICATION_CHANNELS.IN_APP],
      },
    });
  });
});

describe('wishlist claim conflict notification rendering', () => {
  const conflictIntent: NotificationIntent<'WISHLIST_CLAIM_CONFLICT'> = {
    userId: 'claimer-1',
    type: NOTIFICATION_TYPES.WISHLIST_CLAIM_CONFLICT,
    sourceIdentifier: 'claim-conflict:pool-1:wish-9',
    payload: {
      wishlistItemId: 'wish-9',
      itemTitle: 'Noise-cancelling headphones',
      recipientName: 'Taylor',
      recipientUsername: 'taylor',
      poolId: 'pool-1',
      poolTitle: 'Taylor birthday',
      claimId: 'claim-1',
    },
  };

  beforeEach(() => {
    createPreferenceToken.mockResolvedValue('preference-token');
  });

  it('renders the bell notification with Keep/Release actions and no pool identity', async () => {
    const inApp = await renderNotificationChannel(
      conflictIntent,
      NOTIFICATION_CHANNELS.IN_APP,
    );

    expect(inApp).toMatchObject({
      messageKey: 'notifications.wishlistClaimConflict.message',
      messageParams: JSON.stringify({
        item: 'Noise-cancelling headphones',
        recipient: 'Taylor',
      }),
      targetUrl: '/users/taylor/wishlist',
      metadata: JSON.stringify({
        wishlistItemId: 'wish-9',
        claimId: 'claim-1',
      }),
      actions: JSON.stringify([
        {
          kind: 'WISHLIST_CLAIM_KEEP',
          labelKey: 'notifications.wishlistClaimConflict.keep',
        },
        {
          kind: 'WISHLIST_CLAIM_RELEASE',
          labelKey: 'notifications.wishlistClaimConflict.release',
        },
      ]),
    });
    // Never leaks the pool or group identity to the claim holder.
    expect(JSON.stringify(inApp)).not.toContain('pool-1');
    expect(JSON.stringify(inApp)).not.toContain('Taylor birthday');
  });

  it('renders web push pointing at the wishlist, not the pool', async () => {
    const push = await renderNotificationChannel(
      conflictIntent,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );

    expect(push).toEqual({
      title: 'Still getting this?',
      body: 'A group has also decided to get Noise-cancelling headphones for Taylor. Are you still getting it yourself?',
      url: '/users/taylor/wishlist',
      tag: 'claim-conflict:pool-1:wish-9',
    });
  });

  it('renders the opt-in email without naming the pool', async () => {
    const message = await renderNotificationChannel(
      conflictIntent,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const markup = renderToStaticMarkup(message.react);

    expect(message.subject).toBe(
      'Still getting Noise-cancelling headphones for Taylor?',
    );
    expect(markup).toContain('Open wishlist');
    expect(markup).toContain('https://giftpool.example/users/taylor/wishlist');
    expect(markup).toContain('Manage notification preferences');
    expect(markup).not.toContain('Taylor birthday');
    expect(markup).not.toContain('pool-1');
  });

  it('uses the caller-supplied sourceIdentifier instead of deriving one', () => {
    expect(getNotificationOccurrenceKey(conflictIntent)).toBe(
      'claim-conflict:pool-1:wish-9',
    );
  });
});

describe('exchange notifications', () => {
  const payload = {
    exchangeId: 'x1',
    exchangeTitle: 'The Painted 2026',
    organizerUserId: 'fd',
    organizerDisplayName: 'Francisco Di Giandomenico',
  };

  it('derives one occurrence key per exchange per moment', () => {
    expect(
      getNotificationOccurrenceKey({
        userId: 'np',
        type: NOTIFICATION_TYPES.EXCHANGE_NAMES_DRAWN,
        payload,
      }),
    ).toBe('exchange:x1:drawn');
    expect(
      getNotificationOccurrenceKey({
        userId: 'np',
        type: NOTIFICATION_TYPES.EXCHANGE_REVEALED,
        payload: { ...payload, finalStatus: 'REVEALED' },
      }),
    ).toBe('exchange:x1:revealed');
  });

  it('renders "names drawn" without naming anyone but the exchange', async () => {
    createPreferenceToken.mockResolvedValue('token-1');
    const intent = {
      userId: 'np',
      type: NOTIFICATION_TYPES.EXCHANGE_NAMES_DRAWN,
      payload,
    } as const;
    const inApp = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.IN_APP,
    );
    expect(inApp).toMatchObject({
      messageKey: 'notifications.exchangeNamesDrawn.message',
      targetUrl: '/exchanges/x1',
    });
    const push = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    expect(push).toEqual({
      title: 'You have someone to shop for',
      body: 'The Painted 2026 names are drawn. Open Gift Pool to see who you drew.',
      url: '/exchanges/x1',
      tag: 'exchange:x1:drawn',
    });
    const email = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const html = renderToStaticMarkup(email.react);
    expect(email.subject).toContain('names are drawn');
    expect(html).toContain('See who you drew');
    expect(html).toContain('https://giftpool.example/exchanges/x1');
    expect(html).not.toMatch(/Agustin|Nicolas/);
  });

  it('says a note arrived without saying what it says or who sent it', async () => {
    createPreferenceToken.mockResolvedValue('token-1');
    const intent = {
      userId: 'np',
      type: NOTIFICATION_TYPES.EXCHANGE_NOTE_RECEIVED,
      payload: {
        ...payload,
        noteId: 'note-1',
        thread: 'FROM_YOUR_GIFTER',
        noteCount: 2,
      },
    } as const;

    const push = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    // A push preview is read by whoever is standing next to them, and the
    // sender is the entire game.
    expect(push.body).not.toMatch(/Agustin|Nicolas|Francisco/);
    expect(push.body).not.toContain("I've got your gift");
    expect(push.tag).toBe('exchange-note:note-1');

    const email = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const html = renderToStaticMarkup(email.react);
    expect(html).toContain('2 notes');
    expect(html).toContain('Read it');
    // The email's button lands on the thread too — otherwise one channel
    // opens it and the other two don't.
    expect(html).toContain('/exchanges/x1#notes');
    expect(html).not.toMatch(/Agustin|Nicolas/);

    const inApp = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.IN_APP,
    );
    expect(inApp).toMatchObject({
      messageKey: 'notifications.exchangeNoteReceived.message',
      // Opens the thread, not the top of the page (board §8).
      targetUrl: '/exchanges/x1#notes',
    });
  });

  it('names the giftee for the gifter, and nobody for the displaced person', async () => {
    createPreferenceToken.mockResolvedValue('token-1');
    const changedAt = new Date('2026-12-13T09:00:00Z');

    const inherited = {
      userId: 'np',
      type: NOTIFICATION_TYPES.EXCHANGE_YOUR_PERSON_CHANGED,
      payload: {
        ...payload,
        gifteeDisplayName: 'Agustin Luque',
        changedAt,
      },
    } as const;
    const inAppInherited = await renderNotificationChannel(
      inherited,
      NOTIFICATION_CHANNELS.IN_APP,
    );
    // The gifter has to know who to shop for.
    expect(inAppInherited).toMatchObject({
      messageKey: 'notifications.exchangePersonChanged.message',
    });
    const pushInherited = await renderNotificationChannel(
      inherited,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    // But not on a lock screen someone else can read.
    expect(pushInherited.title).not.toContain('Agustin');
    expect(pushInherited.body).not.toContain('Agustin');

    const displaced = {
      userId: 'al',
      type: NOTIFICATION_TYPES.EXCHANGE_NEW_GIFTER,
      payload: { ...payload, changedAt },
    } as const;
    const push = await renderNotificationChannel(
      displaced,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    const email = await renderNotificationChannel(
      displaced,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const html = renderToStaticMarkup(email.react);
    // Who has you is the one thing the exchange exists to keep, so no
    // channel carries a name.
    for (const text of [push.title, push.body, html, email.subject]) {
      expect(text).not.toMatch(/Agustin|Nicolas Burroni/);
    }
  });

  it('keys a note batch so a re-sweep is silent', () => {
    expect(
      getNotificationOccurrenceKey({
        userId: 'np',
        type: NOTIFICATION_TYPES.EXCHANGE_NOTE_RECEIVED,
        payload: {
          ...payload,
          noteId: 'note-1',
          thread: 'FROM_YOUR_PERSON',
          noteCount: 1,
        },
      }),
    ).toBe('exchange-note:note-1');
  });

  it('renders the secret-forever finish differently from a reveal', async () => {
    const revealed = await renderNotificationChannel(
      {
        userId: 'np',
        type: NOTIFICATION_TYPES.EXCHANGE_REVEALED,
        payload: { ...payload, finalStatus: 'REVEALED' },
      },
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    const finished = await renderNotificationChannel(
      {
        userId: 'np',
        type: NOTIFICATION_TYPES.EXCHANGE_REVEALED,
        payload: { ...payload, finalStatus: 'FINISHED' },
      },
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    expect(revealed.body).toBe(
      'The Painted 2026 pairings are revealed — see who had you',
    );
    expect(finished.body).toBe(
      'The Painted 2026 is finished — see how the guesses landed',
    );
  });

  it('sends a cancelled exchange to the page that explains it', async () => {
    const inApp = await renderNotificationChannel(
      {
        userId: 'np',
        type: NOTIFICATION_TYPES.EXCHANGE_CANCELLED,
        payload,
      },
      NOTIFICATION_CHANNELS.IN_APP,
    );
    // The exchange page renders a "this was cancelled" card, so it is more
    // use than the bare list — and it matches where the "started"
    // notification the same people already have points.
    expect(inApp.targetUrl).toBe('/exchanges/x1');
  });
});

describe('gift plan change notification rendering', () => {
  const claimed = {
    transitionId: 't1',
    wishlistItemId: 'item-1',
    itemTitle: 'Casserole pot',
    recipientName: 'Maya',
    recipientUsername: 'maya',
    recordId: 'record-1',
  };
  const pooled = {
    transitionId: 't1',
    wishlistItemId: 'item-1',
    itemTitle: 'Casserole pot',
    recipientName: 'Maya',
    poolId: 'pool-1',
    poolTitle: 'Maya turns 30',
  };

  it('tells a claimant in every channel, linking the wishlist they claimed on', async () => {
    createPreferenceToken.mockResolvedValue('token-1');
    const intent = {
      userId: 'friend-1',
      type: NOTIFICATION_TYPES.CLAIMED_ITEM_RECEIVED,
      payload: claimed,
    } as const;

    expect(getNotificationOccurrenceKey(intent)).toBe('item-transition:t1');
    const inApp = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.IN_APP,
    );
    // Only the bell can answer, so only the bell asks.
    expect(inApp).toMatchObject({
      messageKey: 'notifications.claimedItemReceived.askMessage',
      targetUrl: '/users/maya/wishlist',
    });
    expect(JSON.parse(inApp.metadata!)).toEqual({
      transitionId: 't1',
      wishlistItemId: 'item-1',
      recordId: 'record-1',
    });
    expect(JSON.parse(inApp.actions!)).toEqual([
      { kind: 'GIFT_GIVER_YES', labelKey: 'notifications.giftGiver.soloYes' },
      { kind: 'GIFT_GIVER_NO', labelKey: 'notifications.giftGiver.soloNo' },
    ]);
    const push = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    expect(push).toEqual({
      title: 'They already have it',
      body: 'Maya already has Casserole pot, so your claim is closed.',
      url: '/users/maya/wishlist',
      tag: 'item-transition:t1',
    });
    const email = await renderNotificationChannel(
      intent,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const html = renderToStaticMarkup(email.react);
    expect(email.subject).toBe('They already have it');
    expect(html).toContain(
      'Maya already has Casserole pot, so your claim is closed.',
    );
    expect(html).not.toContain('Was it from you?');
    expect(html).toContain('https://giftpool.example/users/maya/wishlist');
    expect(html).toContain('Open wishlist');
    expect(html).toContain('token=token-1');
  });

  it('asks only the organizer of a pool that chose the gift whether it was theirs', async () => {
    const intent = (askManager: boolean) =>
      ({
        userId: 'organizer-1',
        type: NOTIFICATION_TYPES.POOL_ITEM_RECEIVED,
        context: { kind: 'POOL', poolId: 'pool-1' },
        payload: { ...pooled, stage: 'CHOSEN', askManager },
      }) as const;

    const asked = await renderNotificationChannel(
      intent(true),
      NOTIFICATION_CHANNELS.IN_APP,
    );
    expect(asked.messageKey).toBe('notifications.poolItemReceived.askMessage');
    expect(JSON.parse(asked.actions!)).toEqual([
      { kind: 'GIFT_GIVER_YES', labelKey: 'notifications.giftGiver.poolYes' },
      { kind: 'GIFT_GIVER_NO', labelKey: 'notifications.giftGiver.poolNo' },
    ]);
    const askedByPush = await renderNotificationChannel(
      intent(true),
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    expect(askedByPush.body).toBe(
      'Maya already has Casserole pot, the gift Maya turns 30 chose, so someone may have given it.',
    );
    const told = await renderNotificationChannel(
      intent(false),
      NOTIFICATION_CHANNELS.IN_APP,
    );
    expect(told.messageKey).toBe(
      'notifications.poolItemReceived.chosenMessage',
    );
    expect(told.actions).toBeUndefined();
  });

  it.each([
    [
      NOTIFICATION_TYPES.CLAIMED_ITEM_REMOVED,
      'Maya removed Casserole pot from their wishlist, so your claim was released.',
    ],
    [
      NOTIFICATION_TYPES.CLAIMED_ITEM_RESTORED,
      'Maya put Casserole pot back on their wishlist, and your claim is back too.',
    ],
  ] as const)(
    'words %s for the claimant, with nothing to answer',
    async (type, body) => {
      const intent = { userId: 'friend-1', type, payload: claimed };
      const push = await renderNotificationChannel(
        intent,
        NOTIFICATION_CHANNELS.WEB_PUSH,
      );
      expect(push.body).toBe(body);
      const inApp = await renderNotificationChannel(
        intent,
        NOTIFICATION_CHANNELS.IN_APP,
      );
      expect(inApp.actions).toBeUndefined();
    },
  );

  it('words a pool notice by whether the item was an idea or the chosen gift, and keys it per pool', async () => {
    createPreferenceToken.mockResolvedValue('token-1');
    const chosen = {
      userId: 'member-1',
      type: NOTIFICATION_TYPES.POOL_ITEM_REMOVED,
      context: { kind: 'POOL', poolId: 'pool-1' },
      payload: { ...pooled, stage: 'CHOSEN' },
    } as const;
    const idea = {
      ...chosen,
      type: NOTIFICATION_TYPES.POOL_ITEM_RECEIVED,
      payload: { ...pooled, stage: 'IDEA', askManager: true },
    } as const;

    expect(getNotificationOccurrenceKey(chosen)).toBe(
      'item-transition:t1:pool:pool-1',
    );
    const push = await renderNotificationChannel(
      chosen,
      NOTIFICATION_CHANNELS.WEB_PUSH,
    );
    expect(push).toMatchObject({
      title: 'Off their wishlist',
      body: 'Maya took Casserole pot, the gift Maya turns 30 chose, off their wishlist.',
      url: '/pools/pool-1',
    });
    const inApp = await renderNotificationChannel(
      idea,
      NOTIFICATION_CHANNELS.IN_APP,
    );
    expect(inApp).toMatchObject({
      messageKey: 'notifications.poolItemReceived.ideaMessage',
      targetUrl: '/pools/pool-1',
    });
    expect(JSON.parse(inApp.metadata!)).toMatchObject({ poolId: 'pool-1' });
    // A pool still weighing ideas has given nothing, so even its organizer
    // is not asked.
    expect(inApp.actions).toBeUndefined();
    const email = await renderNotificationChannel(
      idea,
      NOTIFICATION_CHANNELS.EMAIL,
    );
    const html = renderToStaticMarkup(email.react);
    expect(html).toContain(
      'Maya already has Casserole pot, one of the ideas in Maya turns 30. It stays an idea until the group removes it.',
    );
    expect(html).toContain('Open pool');
  });

  it.each([
    [
      'IDEA',
      'Maya put Casserole pot back on their wishlist. It is still an idea in Maya turns 30.',
    ],
    [
      'CHOSEN',
      'Maya put Casserole pot, the gift Maya turns 30 chose, back on their wishlist.',
    ],
  ] as const)(
    'words a put-back for a pool at the %s stage',
    async (stage, body) => {
      const push = await renderNotificationChannel(
        {
          userId: 'member-1',
          type: NOTIFICATION_TYPES.POOL_ITEM_RESTORED,
          context: { kind: 'POOL', poolId: 'pool-1' },
          payload: { ...pooled, stage },
        },
        NOTIFICATION_CHANNELS.WEB_PUSH,
      );
      expect(push).toMatchObject({ title: 'Back on their wishlist', body });
    },
  );
});
