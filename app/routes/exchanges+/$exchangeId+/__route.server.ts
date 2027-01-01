import {
  data,
  type ActionFunctionArgs,
  type LoaderFunctionArgs,
} from 'react-router';
import { z } from 'zod';
import { requireUserId } from '#app/utils/auth.server.ts';
import { getHints } from '#app/utils/client-hints.tsx';
import { getDomainUrl } from '#app/utils/misc.tsx';
import { prisma } from '#app/utils/db.server.ts';
import {
  GIFT_OUTCOME,
  GIFT_STAGE,
  REVEAL_MODE,
} from '#app/utils/exchange-constants.ts';
import {
  autoRevealInstant,
  dateInputToUtcMidnight,
  defaultAutoRevealInstant,
} from '#app/utils/exchange-dates.ts';
import { EXCHANGE_INTENT } from '#app/utils/exchange-intents.ts';

import {
  addExclusion,
  cancelExchange,
  dismissJoinPrompt,
  drawNames,
  getViewerProjection,
  markAssignmentViewed,
  generateExchangeInviteCode,
  previewExchangeReminder,
  removeExclusion,
  reveal,
  sendExchangeReminder,
  sendNote,
  setGiftLabel,
  setGiftStage,
  setGuess,
  setHintHidden,
  setWrittenHintsAccepted,
  setParticipation,
  setReceived,
  updateExchangeSettings,
} from '#app/utils/exchanges.server.ts';
import { OCCASION_TYPE } from '#app/utils/pool-constants.ts';
import { redirectWithToast } from '#app/utils/toast.server.ts';

// ─── Loader ───────────────────────────────────────────────────────────────────

// The single call. Every denial inside is one 404; the projection is already
// shaped for this viewer's role, so nothing pairing-shaped can reach the
// client by accident.
export async function loader({ request, params }: LoaderFunctionArgs) {
  const userId = await requireUserId(request);
  const { timeZone } = getHints(request);
  const now = new Date();
  const view = await getViewerProjection({
    exchangeId: params.exchangeId!,
    viewerId: userId,
    now,
    timeZone,
  });
  // The pre-draw participant page offers exactly one useful action: update
  // your own wishlist. The count makes that nudge concrete.
  const viewerWishlistItemCount =
    view.viewer.participation === 'IN' && view.exchange.status === 'GATHERING'
      ? await prisma.wishlistItem.count({
          where: { ownerId: userId, status: 'ACTIVE' },
        })
      : null;
  // Only the organizer, and only while answers still matter. The count is
  // aggregate — there is no recipient list to hand the page.
  const reminder =
    view.viewer.role === 'ORGANIZER' && view.exchange.status === 'GATHERING'
      ? await previewExchangeReminder({
          exchangeId: params.exchangeId!,
          actorId: userId,
          now,
        })
      : null;
  return {
    view,
    now: now.toISOString(),
    timeZone,
    viewerWishlistItemCount,
    reminder,
    // Built here rather than from `window.location` so the server and the
    // browser render the same string — a mismatch makes React throw the
    // markup away and re-render on hydration.
    origin: getDomainUrl(request),
  };
}

// ─── Action ───────────────────────────────────────────────────────────────────

const Base = z.object({ exchangeId: z.string().min(1) });
const OnOff = z.enum(['on', 'off']);

const ActionSchema = z.discriminatedUnion('intent', [
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.OptIn) }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.OptOut) }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.AddExclusion),
    userAId: z.string().min(1),
    userBId: z.string().min(1),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.RemoveExclusion),
    exclusionId: z.string().min(1),
  }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.DrawNames) }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SetGiftStage),
    stage: z.enum([
      GIFT_STAGE.NONE,
      GIFT_STAGE.GOT_IT,
      GIFT_STAGE.WRAPPED,
      GIFT_STAGE.GIVEN,
    ]),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SetReceived),
    outcome: z.enum([GIFT_OUTCOME.LOVED, GIFT_OUTCOME.OKAY]),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SetGiftLabel),
    label: z.string().max(120).optional(),
  }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.MarkAssignmentViewed) }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.Reveal) }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.Cancel) }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.DismissJoinPrompt) }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SendNote),
    direction: z.enum(['TO_GIFTEE', 'TO_GIFTER']),
    presetKey: z.string().min(1).max(64),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SendClue),
    // Only the key: the sentence itself is derived server-side from what is
    // actually true of this sender.
    presetKey: z.string().min(1).max(64),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SendHint),
    // Only bounds the request. The real limit applies to the normalised text,
    // and a form post turns every newline into two characters.
    text: z.string().max(1000),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SetHintHidden),
    noteId: z.string().min(1).max(64),
    hidden: OnOff,
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SetWrittenHints),
    accepted: OnOff,
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SetGuess),
    guessedUserId: z.string().min(1).max(64),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SendThanks),
    presetKey: z.string().min(1).max(64),
  }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.SendReminder),
    idempotencyKey: z.string().min(1).max(64),
  }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.CreateInviteLink) }),
  Base.extend({ intent: z.literal(EXCHANGE_INTENT.ReplaceInviteLink) }),
  Base.extend({
    intent: z.literal(EXCHANGE_INTENT.UpdateSettings),
    title: z.string().trim().max(100).optional(),
    occasionType: z.string().optional(),
    eventDate: z.string().optional(),
    spendingGuideline: z.string().trim().max(80).optional(),
    revealMode: z
      .enum([REVEAL_MODE.ORGANIZER, REVEAL_MODE.SECRET_FOREVER])
      .optional(),
    autoReveal: OnOff.optional(),
    autoRevealDate: z.string().optional(),
    avoidRepeats: OnOff.optional(),
  }),
]);

type ThrownData = { data: { error?: string }; init?: ResponseInit | null };

function isThrownData(error: unknown): error is ThrownData {
  return (
    !!error && typeof error === 'object' && 'data' in error && 'init' in error
  );
}

export async function action({ request, params }: ActionFunctionArgs) {
  const userId = await requireUserId(request);
  const exchangeId = params.exchangeId!;
  const { timeZone } = getHints(request);
  const formData = await request.formData();
  const raw = Object.fromEntries(formData.entries());
  const parsed = ActionSchema.safeParse({ ...raw, exchangeId });
  if (!parsed.success) {
    return data({ error: 'That request was not understood.' }, { status: 400 });
  }
  const v = parsed.data;

  try {
    switch (v.intent) {
      case EXCHANGE_INTENT.OptIn:
        await setParticipation({ exchangeId, userId, status: 'IN' });
        return data({ ok: true });
      case EXCHANGE_INTENT.OptOut:
        await setParticipation({ exchangeId, userId, status: 'OUT' });
        return data({ ok: true });
      case EXCHANGE_INTENT.AddExclusion:
        await addExclusion({
          exchangeId,
          actorId: userId,
          userAId: v.userAId,
          userBId: v.userBId,
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.RemoveExclusion:
        await removeExclusion({
          exchangeId,
          actorId: userId,
          exclusionId: v.exclusionId,
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.DrawNames: {
        const result = await drawNames({ exchangeId, actorId: userId });
        if (result.status === 'DRAWN') return data({ ok: true, drawn: true });
        return data(
          {
            error:
              result.preview.kind === 'TOO_FEW'
                ? 'An exchange needs three people.'
                : `These exclusions leave nobody for ${result.preview.kind === 'INFEASIBLE' ? result.preview.blockedName : 'someone'}.`,
            preview: result.preview,
          },
          { status: 409 },
        );
      }
      case EXCHANGE_INTENT.SetGiftStage:
        await setGiftStage({ exchangeId, userId, stage: v.stage });
        return data({ ok: true });
      case EXCHANGE_INTENT.SetReceived:
        await setReceived({ exchangeId, userId, outcome: v.outcome, timeZone });
        return data({ ok: true });
      case EXCHANGE_INTENT.SetGiftLabel:
        await setGiftLabel({ exchangeId, userId, label: v.label ?? null });
        return data({ ok: true });
      case EXCHANGE_INTENT.MarkAssignmentViewed:
        await markAssignmentViewed({ exchangeId, userId });
        return data({ ok: true });
      case EXCHANGE_INTENT.Reveal: {
        const result = await reveal({ exchangeId, actorId: userId, timeZone });
        if (result.status === 'NOT_YET') {
          return data(
            { error: 'You can reveal from the exchange date onwards.' },
            { status: 409 },
          );
        }
        return data({ ok: true, revealed: true });
      }
      case EXCHANGE_INTENT.Cancel: {
        await cancelExchange({ exchangeId, actorId: userId });
        return redirectWithToast('/exchanges', {
          type: 'success',
          title: 'Exchange cancelled',
          description: 'Everyone who was in has been told.',
        });
      }
      case EXCHANGE_INTENT.DismissJoinPrompt:
        await dismissJoinPrompt({ exchangeId, userId });
        return data({ ok: true });
      case EXCHANGE_INTENT.SendNote:
        await sendNote({
          exchangeId,
          senderId: userId,
          direction: v.direction,
          kind: 'NOTE',
          presetKey: v.presetKey,
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.SendClue:
        await sendNote({
          exchangeId,
          senderId: userId,
          direction: 'TO_GIFTEE',
          kind: 'CLUE',
          presetKey: v.presetKey,
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.SendHint:
        await sendNote({
          exchangeId,
          senderId: userId,
          direction: 'TO_GIFTEE',
          kind: 'HINT',
          text: v.text,
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.SetHintHidden:
        await setHintHidden({
          exchangeId,
          viewerId: userId,
          noteId: v.noteId,
          hidden: v.hidden === 'on',
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.SetWrittenHints:
        await setWrittenHintsAccepted({
          exchangeId,
          viewerId: userId,
          accepted: v.accepted === 'on',
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.CreateInviteLink:
      case EXCHANGE_INTENT.ReplaceInviteLink: {
        // "New link" is a fresh code, not a revoke-then-create: the old one
        // stops working the moment the new one exists.
        const code = await generateExchangeInviteCode({
          exchangeId,
          actorId: userId,
        });
        return data({ ok: true, inviteCode: code });
      }
      case EXCHANGE_INTENT.SendReminder: {
        const result = await sendExchangeReminder({
          exchangeId,
          actorId: userId,
          idempotencyKey: v.idempotencyKey,
        });
        return data({ ok: true, reminder: result });
      }
      case EXCHANGE_INTENT.SendThanks:
        await sendNote({
          exchangeId,
          senderId: userId,
          direction: 'TO_GIFTER',
          kind: 'THANKS',
          presetKey: v.presetKey,
        });
        return data({ ok: true });
      case EXCHANGE_INTENT.SetGuess: {
        const guess = await setGuess({
          exchangeId,
          guesserId: userId,
          guessedUserId: v.guessedUserId,
        });
        return data({ ok: true, guess });
      }
      case EXCHANGE_INTENT.UpdateSettings: {
        const current = await prisma.exchange.findUnique({
          where: { id: exchangeId },
          select: { eventDate: true },
        });
        const eventDate =
          v.eventDate !== undefined
            ? dateInputToUtcMidnight(v.eventDate)
            : undefined;
        if (v.eventDate !== undefined && !eventDate) {
          return data({ error: 'Pick a real date.' }, { status: 400 });
        }
        const effectiveEventDate = eventDate ?? current?.eventDate;
        let autoRevealAt: Date | null | undefined;
        if (v.autoReveal === 'off') {
          autoRevealAt = null;
        } else if (v.autoReveal === 'on' && effectiveEventDate) {
          autoRevealAt = v.autoRevealDate
            ? autoRevealInstant(v.autoRevealDate, timeZone)
            : defaultAutoRevealInstant(effectiveEventDate, timeZone);
          if (!autoRevealAt) {
            return data({ error: 'Pick a real date.' }, { status: 400 });
          }
        }
        await updateExchangeSettings({
          exchangeId,
          actorId: userId,
          patch: {
            ...(v.title !== undefined ? { title: v.title } : {}),
            ...(v.occasionType !== undefined
              ? {
                  occasionType: (v.occasionType in OCCASION_TYPE
                    ? v.occasionType
                    : OCCASION_TYPE.OTHER) as keyof typeof OCCASION_TYPE,
                }
              : {}),
            ...(eventDate ? { eventDate } : {}),
            ...(v.spendingGuideline !== undefined
              ? { spendingGuideline: v.spendingGuideline || null }
              : {}),
            ...(v.revealMode !== undefined ? { revealMode: v.revealMode } : {}),
            ...(autoRevealAt !== undefined ? { autoRevealAt } : {}),
            ...(v.avoidRepeats !== undefined
              ? { avoidRepeatsLookback: v.avoidRepeats === 'on' ? 2 : null }
              : {}),
          },
        });
        return data({ ok: true });
      }
    }
  } catch (error) {
    // Domain refusals (403/404/409/400) come back as data so a fetcher-driven
    // control can show them in place. A thrown response would bubble to the
    // route error boundary and destroy the page the user is looking at.
    if (isThrownData(error)) {
      return data(
        { error: error.data.error ?? 'Something went wrong.' },
        { status: error.init?.status ?? 400 },
      );
    }
    throw error;
  }
}
