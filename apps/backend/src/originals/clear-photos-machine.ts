import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withPromise, withTimeout } from "@mantaq/sugar";

/** How long the other phones have to say that they keep the photos. */
export const HOLD_ANSWER_MS = 10_000;

/** The work of one round; `ids` are photos of one album. */
export interface ClearRoundPort {
  /** Puts them on the cleared list as `asking` and takes this phone's notes back. */
  withdrawNotes(ids: readonly string[]): Promise<void>;
  /** Asks every connected phone of the album. */
  askPhones(ids: readonly string[]): void;
  /** Marks them `cleared`, then deletes their bytes. Answers with the ones that were not in use, which are gone. */
  clearBytes(ids: readonly string[]): Promise<readonly string[]>;
  /** Writes the notes again and takes them off the cleared list. */
  putNotesBack(ids: readonly string[]): Promise<void>;
}

export interface ClearRoundContext {
  /** No other phone has said yes to these. */
  unconfirmed: readonly string[];
  /** Another phone keeps these. */
  confirmed: readonly string[];
  /** These are off this phone. */
  cleared: readonly string[];
}

/** This phone stops saying that it has the photos, so two phones clearing at once cannot count on each other. */
const withdrawingNotes = state("withdrawingNotes")();
/** The other phones are asked whether they have the photos and keep them. */
const askingPhones = state("askingPhones")();
/** The photos another phone keeps are deleted here. */
const clearingBytes = state("clearingBytes")();
/** The photos that stay are listed as held by this phone again. */
const puttingNotesBack = state("puttingNotesBack")();
/** Every photo of the round is off this phone. */
const clearedAll = state("clearedAll")().final();
/** Some are off this phone; the others stayed. */
const clearedSome = state("clearedSome")().final();
/** Every photo stayed on this phone. */
const keptAll = state("keptAll")().final();

/** Another phone of the album said that it has these photos and keeps them. */
const phoneConfirmed = event("phoneConfirmed")<{
  /** @example ["beach"] */
  ids: readonly string[];
}>();

/** Every phone that was asked has answered. */
const everyoneAnswered = event("everyoneAnswered")();

/** The notes are off this phone's drive. */
const notesWithdrawn = event("notesWithdrawn")();
/** A note could not be taken back, so nobody is asked. */
const withdrawFailed = event("withdrawFailed")();
/** The time to answer is over. */
const answerTimeOver = event("answerTimeOver")();
/** The bytes of these photos are gone. */
const bytesCleared = event("bytesCleared")<{ ids: readonly string[] }>();
/** The photos that stayed are listed again. */
const notesPutBack = event("notesPutBack")();

/** Used when no port is given, as on the flow page: every step works and nobody answers by itself. */
const previewPort: ClearRoundPort = {
  withdrawNotes: () => Promise.resolve(),
  askPhones: () => {},
  clearBytes: (ids) => Promise.resolve(ids),
  putNotesBack: () => Promise.resolve(),
};

function without(ids: readonly string[], gone: readonly string[]): string[] {
  return ids.filter((id) => !gone.includes(id));
}

/** The photos of a round that are still on this phone. */
export function keptIn(round: ClearRoundContext): string[] {
  return [...round.unconfirmed, ...without(round.confirmed, round.cleared)];
}

function afterAnswers(round: ClearRoundContext) {
  return round.confirmed.length > 0 ? clearingBytes : puttingNotesBack;
}

export interface ClearRoundOptions {
  clock: Clock;
  port?: ClearRoundPort;
  ids?: readonly string[];
}

/**
 * One round of clearing originals off this phone. A photo is deleted only after another phone said yes in this
 * round. When the app is closed on the way, the cleared list says how far it was: `asking` is undone at the next
 * start, `cleared` is finished.
 */
export const clearPhotosMachine = machine("clearPhotos", {
  create: (options: ClearRoundOptions) => {
    const { clock, port = previewPort, ids = ["beach", "cabin"] } = options;
    const start: ClearRoundContext = { unconfirmed: ids, confirmed: [], cleared: [] };
    return Actor({
      clock,
      inputs: [phoneConfirmed, everyoneAnswered],
      internal: [notesWithdrawn, withdrawFailed, answerTimeOver, bytesCleared, notesPutBack],
      outputs: [],
      states: [
        withdrawingNotes,
        askingPhones,
        clearingBytes,
        puttingNotesBack,
        clearedAll,
        clearedSome,
        keptAll,
      ],
      initial: withdrawingNotes,
      context: start,
      setup: (m) => {
        m.state(withdrawingNotes)
          /** The photos go on the cleared list, then this phone's notes are taken back. */
          .effect({
            name: "withdrawNotes",
            sends: [notesWithdrawn, withdrawFailed],
            fn: ({ signal, emit, context }) =>
              withPromise({
                promise: port.withdrawNotes(context.get().unconfirmed),
                signal,
                emit,
                events: {
                  success: () => notesWithdrawn.create(),
                  error: () => withdrawFailed.create(),
                },
              }),
          })
          /** Nobody can count on this phone now, so the others are asked. */
          .on(notesWithdrawn, { to: [askingPhones], handler: () => ({ state: askingPhones }) })
          /** Other phones may still count on this one: everything stays. */
          .on(withdrawFailed, {
            to: [puttingNotesBack],
            handler: () => ({ state: puttingNotesBack }),
          });
        m.state(askingPhones)
          /** Every connected phone is asked once and has 10 seconds. */
          .effect({
            name: "askPhones",
            sends: [answerTimeOver],
            fn: (input) => {
              port.askPhones(input.context.get().unconfirmed);
              return withTimeout(HOLD_ANSWER_MS, { input, event: () => answerTimeOver.create() });
            },
          })
          /** A phone keeps some of the photos. Once each photo has a yes the wait is over. */
          .on(phoneConfirmed, {
            to: [clearingBytes],
            handler: (e, { context }) => {
              const round = context.get();
              const unconfirmed = without(round.unconfirmed, e.payload.ids);
              const confirmed = [...round.confirmed, ...without(round.unconfirmed, unconfirmed)];
              context.set({ ...round, unconfirmed, confirmed });
              return unconfirmed.length === 0 ? { state: clearingBytes } : {};
            },
          })
          /** Nobody is left to wait for: as when the time is over. */
          .on(everyoneAnswered, {
            to: [clearingBytes, puttingNotesBack],
            handler: (_e, { context }) => ({ state: afterAnswers(context.get()) }),
          })
          /** The photos with a yes go. Without a single yes everything stays. */
          .on(answerTimeOver, {
            to: [clearingBytes, puttingNotesBack],
            handler: (_e, { context }) => ({ state: afterAnswers(context.get()) }),
          });
        m.state(clearingBytes)
          /** The photos with a yes are deleted here. After a failure they stay marked, and the next start finishes them. */
          .effect({
            name: "clearBytes",
            sends: [bytesCleared],
            fn: ({ signal, emit, context }) => {
              const { confirmed } = context.get();
              return withPromise({
                promise: port.clearBytes(confirmed),
                signal,
                emit,
                events: {
                  success: (cleared) => bytesCleared.create({ ids: cleared }),
                  error: () => bytesCleared.create({ ids: confirmed }),
                },
              });
            },
          })
          /** What had no yes, or was in use, is listed again. */
          .on(bytesCleared, {
            to: [clearedAll, puttingNotesBack],
            handler: (e, { context }) => {
              const round = { ...context.get(), cleared: e.payload.ids };
              context.set(round);
              return { state: keptIn(round).length === 0 ? clearedAll : puttingNotesBack };
            },
          });
        m.state(puttingNotesBack)
          /** The notes of the photos that stayed are written again. After a failure the next start writes them. */
          .effect({
            name: "putNotesBack",
            sends: [notesPutBack],
            fn: ({ signal, emit, context }) =>
              withPromise({
                promise: port.putNotesBack(keptIn(context.get())),
                signal,
                emit,
                events: {
                  success: () => notesPutBack.create(),
                  error: () => notesPutBack.create(),
                },
              }),
          })
          /** The round is over. */
          .on(notesPutBack, {
            to: [clearedSome, keptAll],
            handler: (_e, { context }) => ({
              state: context.get().cleared.length > 0 ? clearedSome : keptAll,
            }),
          });
      },
    });
  },
});
