import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type { DeclinedAsk, JoinRequest } from "@justus/core";
import { gateway } from "../gateway";
import { askBackend, codeOf, fatalErrorOf, stateNameOf } from "./actor-utils";
import { removeRequestFromList } from "./requests-list";
import type { LetIn } from "../utils/people";

import { copy } from "../copy/copy";
/**
 * Join-request inbox: pending "<name> wants to join <album>" requests shown
 * to this device's Admins, each with Yes/No. Same actor pattern as
 * the other machines.
 */

/** The role Accept all lets everyone in as: Viewer ("reader") or Collaborator ("member"). */
export type AcceptAllRole = "reader" | "member";

/** The answers on their way: `next` is being sent now, `after` waits its turn, `sent` have gone. */
type Answers = {
  folderId: string;
  role: AcceptAllRole;
  next: string;
  after: string[];
  sent: number;
  /** The identity each person's row showed when it was tapped. */
  askedBy: Record<string, string | undefined>;
  /** Started on the Accept all sheet: the end is one total, not a word per person. */
  isAcceptAll: boolean;
};

/** The people the Accept all sheet names, and the role they get. */
export type AcceptAllSheet = {
  folderId: string;
  requesterKeys: string[];
  role: AcceptAllRole;
  /** The identity each person's row showed when it was tapped. */
  askedBy: Record<string, string | undefined>;
};

const REQUESTS_STATES = [
  "requestsNotLoaded",
  "loadingRequests",
  "showingRequests",
  "confirmingAcceptAll",
  "sendingAnswers",
  "couldNotLoadRequests",
  "couldNotSendAnswer",
] as const;

/** The inbox of requests to join the person's albums has not been loaded yet. */
const requestsNotLoaded = state("requestsNotLoaded")();
/** Loading the requests from people who want to join; those already listed stay on screen and can be answered. */
const loadingRequests = state("loadingRequests")();
/** The requests are shown, each with Yes and No. */
const showingRequests = state("showingRequests")();
/** The Admin tapped Accept all: a sheet names everyone it would let in, with their check codes; nobody is answered until Accept. */
const confirmingAcceptAll = state("confirmingAcceptAll")<AcceptAllSheet>();
/** Sending the Yes or No, or each Yes of Accept all in turn; every button is off meanwhile and each card leaves as its answer is sent. */
const sendingAnswers = state("sendingAnswers")<Answers>();
/** The Yes or No did not go through; the request stays and its card shows why, with Retry. */
const couldNotSendAnswer = state("couldNotSendAnswer")<Answers>();
/** The requests could not be loaded; the person sees the problem and can try again. */
const couldNotLoadRequests = state("couldNotLoadRequests")();

/** The person opens the requests inbox or asks it to reload. */
export const refresh = event("REFRESH")();
/** The list of requests came back. */
const loaded = event("REQUESTS_LOADED")<{ requests: JoinRequest[]; declined: DeclinedAsk[] }>();
/** The requests could not be loaded (no answer, or the app could not reach them). */
const loadFailed = event("LOAD_FAILED")<{ message: string }>();
/** The Admin taps Accept all as Viewers ("reader") or as Collaborators ("member"); only the people on screen at the tap are answered. */
const acceptAll = event("ACCEPT_ALL")<AcceptAllSheet>();
/** The Admin taps Accept on the Accept all sheet. */
const confirmAcceptAll = event("CONFIRM_ACCEPT_ALL")();
/** The Admin cancels the Accept all sheet, taps outside it, or leaves the page; nobody is answered. */
const cancelAcceptAll = event("CANCEL_ACCEPT_ALL")();
/** How many Accept all let in, and as what. */
export type AcceptedBatch = { count: number; role: AcceptAllRole; folderId: string };

/** Whether an output payload is the count, role and album of a finished Accept all. */
export function isAcceptedBatch(payload: unknown): payload is AcceptedBatch {
  if (typeof payload !== "object" || !payload) return false;
  if (!("count" in payload) || !("role" in payload)) return false;
  if (!("folderId" in payload)) return false;
  const { count, role, folderId } = payload;
  const isRole = role === "reader" || role === "member";
  return typeof count === "number" && isRole && typeof folderId === "string";
}

/** Everyone in the batch is in with the role picked; the view says how many, and as what, in one toast. */
export const allAccepted = event("ALL_ACCEPTED")<AcceptedBatch>();
/** Asks this phone had not listed before came in with a reload; never sent for asks already waiting at the first load. */
export const requestsArrived = event("REQUESTS_ARRIVED")<{ requests: JoinRequest[] }>();
/** The person taps Accept as Viewer ("reader") or Accept as Collaborator / Accept ("member") on a request. */
const respond = event("RESPOND")<{
  folderId: string;
  requesterKey: string;
  role: "reader" | "member";
  /** The identity the tapped row showed. */
  requesterIdentity?: string;
}>();
/** The Admin turns Sharing on or off on the card of somebody who asks; it is saved with the Yes. */
const setSharing = event("SET_SHARING")<RequestKey & { isOn: boolean }>();
/** The answer was sent. */
const responded = event("RESPONDED")();
/** The joiner cancelled before the answer; the card leaves. */
const requestWasCancelled = event("REQUEST_WAS_CANCELLED")();
/** The Admin answered a request its joiner had already cancelled; the view says who cancelled. */
export const requestCancelledBeforeAnswer = event("REQUEST_CANCELLED_BEFORE_ANSWER")<{
  requesterName: string;
}>();
/** The answer could not be sent. */
const respondFailed = event("RESPOND_FAILED")<{ message: string }>();
/** The Yes went through; the view says who is in. */
export const answerSent = event("ANSWER_SENT")<{
  folderId: string;
  requesterName: string;
  requesterIdentity: string | undefined;
  role: "reader" | "member";
}>();
/** The Admin taps Decline: the card leaves the list at once but nothing is sent yet, so the toast can offer Undo. */
const holdDecline = event("HOLD_DECLINE")<{ folderId: string; requesterKey: string }>();
/** The Admin taps Undo on the Declined toast: the card comes back exactly as it was. */
const undoDecline = event("UNDO_DECLINE")<{ folderId: string; requesterKey: string }>();
/** The Declined toast closed and the No went through, or the joiner had cancelled; the held request is forgotten. */
const declineSent = event("DECLINE_SENT")<{ folderId: string; requesterKey: string }>();
/** The held No could not be sent; the card comes back so the Admin can answer again. */
const declineFailed = event("DECLINE_FAILED")<{ folderId: string; requesterKey: string }>();
/** A No held before this page loaded (kept in the tab's storage): its card stays hidden until it is sent. */
export const heldBeforeLoad = event("HELD_BEFORE_LOAD")<{ request: JoinRequest }>();
/** A held No could not be sent and the card is back; the view says so. */
export const declineNotSent = event("DECLINE_NOT_SENT")<{ requesterName: string }>();
/** A Decline is held; the view says who with an Undo on the toast. */
export const declineHeld = event("DECLINE_HELD")<{
  folderId: string;
  requesterKey: string;
  /** Which of their asks it is. */
  requestedAt: number;
  requesterName: string;
}>();
/** The page changed: who was let in from it is forgotten. */
const forgetLetIn = event("FORGET_LET_IN")();
/** The person taps Try again after an error, or Retry after a failed answer (the same answer is sent again). */
const retry = event("RETRY")();

type RequestsContext = {
  requests: JoinRequest[];
  /** A list has been loaded at least once, so a later new ask is news. */
  loadedOnce: boolean;
  error: string | null;
  /** Declines waiting for their toast to close, with where each card sat. */
  heldDeclines: { request: JoinRequest; index: number }[];
  /** Everybody the Admin said Yes to since the page opened, sent or not. */
  letIn: readonly LetIn[];
  /** The Nos this phone sent in the last 7 days, as the last load returned them; the album page names them. */
  declined: DeclinedAsk[];
  /** A reload was asked for while one was under way or an answer was being sent: another load follows. */
  reloadAsked: boolean;
  /** Whether Sharing is on for those the Admin moved the switch of, by `keyOf`. */
  sharing: Readonly<Record<string, boolean>>;
  /** The answers that did not go through, and why. A reload keeps them for as long as that person still waits. */
  notSent: { answers: Answers; message: string } | null;
};

const initialContext: RequestsContext = {
  requests: [],
  loadedOnce: false,
  error: null,
  heldDeclines: [],
  letIn: [],
  declined: [],
  reloadAsked: false,
  sharing: {},
  notSent: null,
};

/** The error code the backend gives when the joiner cancelled the request. */
export const REQUEST_CANCELLED_CODE = "justus.photos/request-cancelled";

/** The same ask: one person, one album, one time of asking (a re-ask after a No differs). */
function sameAsk(a: JoinRequest, b: JoinRequest): boolean {
  return (
    a.folderId === b.folderId &&
    a.requesterKey === b.requesterKey &&
    a.requestedAt === b.requestedAt
  );
}

/** What names one request: its album and its asker's key. */
interface RequestKey {
  folderId: string;
  requesterKey: string;
}

function keyOf(request: RequestKey): string {
  return `${request.folderId}/${request.requesterKey}`;
}

/** Whether the switch on the card shows Sharing on: as the Admin left it, or else as it is for somebody who is in the album already. */
export function isSharingOn(
  context: Pick<RequestsContext, "sharing">,
  request: Pick<JoinRequest, "folderId" | "requesterKey" | "isSharingOff">,
): boolean {
  return context.sharing[keyOf(request)] ?? request.isSharingOff !== true;
}

function sameKey(request: RequestKey, key: RequestKey): boolean {
  return request.folderId === key.folderId && request.requesterKey === key.requesterKey;
}

interface IsAskedAgainOptions {
  held: JoinRequest;
}

/** Whether a listed request is a new ask from the person whose No is held, by the rule the phone lists it with: a plain ask with any other time, since their clock can go back; an invite ask only with a later one. */
function isAskedAgain(listed: JoinRequest, options: IsAskedAgainOptions): boolean {
  const { held } = options;
  return listed.viaInvite
    ? listed.requestedAt > held.requestedAt
    : listed.requestedAt !== held.requestedAt;
}

function restoreHeld(context: ContextStore, key: { folderId: string; requesterKey: string }) {
  const ctx = context.get();
  const held = ctx.heldDeclines.find((h) => sameKey(h.request, key));
  if (!held) return null;
  const requests = [...ctx.requests];
  requests.splice(Math.min(held.index, requests.length), 0, held.request);
  context.set({
    ...ctx,
    requests,
    heldDeclines: ctx.heldDeclines.filter((h) => h !== held),
  });
  return held;
}

const nameOf = stateNameOf(REQUESTS_STATES);

/** Whose answer is being sent now. */
function askerOf(answers: Answers): RequestKey {
  return { folderId: answers.folderId, requesterKey: answers.next };
}

interface SharingOfOptions {
  requests: readonly JoinRequest[];
}

/** The switches of people who still ask. A new ask starts with a new switch. */
function sharingOf(context: RequestsContext, options: SharingOfOptions) {
  const { sharing, requests, heldDeclines } = context;
  const before = [...requests, ...heldDeclines.map(({ request }) => request)];
  const still = options.requests.filter((request) => {
    return before.some((earlier) => sameAsk(earlier, request));
  });
  const kept = new Set(still.map(keyOf));
  return Object.fromEntries(Object.entries(sharing).filter(([key]) => kept.has(key)));
}

interface StillNotSentOptions {
  requests: readonly JoinRequest[];
}

/** After anything else happened, Retry sends only the answer on the card: the others of an Accept all have to be accepted again. */
function withoutTheRest(notSent: RequestsContext["notSent"]) {
  return notSent && { ...notSent, answers: { ...notSent.answers, after: [] } };
}

/** The answers that did not go through, until the person they were for asks no more, or as somebody else. */
function stillNotSent(context: RequestsContext, options: StillNotSentOptions) {
  const { notSent } = context;
  if (!notSent) return null;
  const asker = askerOf(notSent.answers);
  const identity = notSent.answers.askedBy[asker.requesterKey];
  const isAsking = options.requests.some((request) => {
    return sameKey(request, asker) && request.requesterIdentity === identity;
  });
  return isAsking ? notSent : null;
}

interface ContextStore {
  get: () => RequestsContext;
  set: (context: RequestsContext) => void;
}

/** The person just answered leaves the list and the next answer goes. After the last one the list reloads, if Accept all sent it or a reload was asked for meanwhile. */
function answerNext(store: ContextStore, answers: Answers) {
  const context = store.get();
  const [next, ...after] = answers.after;
  const requests = removeRequestFromList(context.requests, answers.folderId, answers.next);
  if (next !== undefined) {
    store.set({ ...context, requests });
    return { state: sendingAnswers.create({ ...answers, next, after }) };
  }
  store.set({ ...context, requests, error: null, reloadAsked: false });
  const { folderId, role, sent, isAcceptAll } = answers;
  if (!isAcceptAll) return { state: context.reloadAsked ? loadingRequests : showingRequests };
  if (sent === 0) return { state: loadingRequests };
  return {
    state: loadingRequests,
    emit: [allAccepted.create({ count: sent, role, folderId })],
  };
}

/** Whose answer the card says did not go through: also while the list reloads. */
function failedAnswerOf(snapshot: Snapshot<RequestsContext>): RequestKey | null {
  const isShown = ["couldNotSendAnswer", "loadingRequests"].includes(nameOf(snapshot));
  const { notSent } = snapshot.context;
  return isShown && notSent ? askerOf(notSent.answers) : null;
}

/** The requests inbox view model as a pure function of the actor snapshot. */
export function requestsViewModel(s: Snapshot<RequestsContext>) {
  const state = nameOf(s);
  const fatal = fatalErrorOf(s);
  const failedAnswer = failedAnswerOf(s);
  return {
    requests: s.context.requests,
    state,
    responding: state === "sendingAnswers" || state === "confirmingAcceptAll",
    /** The people the Accept all sheet names, or null when it is closed. */
    acceptAllSheet: state === "confirmingAcceptAll" ? (s.payload as AcceptAllSheet) : null,
    /** Whose answer did not go through, or null. */
    failedAnswer,
    sharing: s.context.sharing,
    settled: state === "showingRequests" || state === "couldNotSendAnswer",
    error:
      fatal?.message ?? s.context.error ?? (failedAnswer && s.context.notSent?.message) ?? null,
    fatal: fatal !== null,
    letIn: s.context.letIn,
    /** Kept Nos, without any still held: those show as held. */
    declined: s.context.declined.filter(
      (d) => !s.context.heldDeclines.some((h) => sameKey(h.request, d)),
    ),
    /** Declined people whose No has not gone out yet: the Undo toast is open, or it is being sent. */
    heldDeclines: s.context.heldDeclines.map((h) => h.request),
  };
}

type RequestsPort = Pick<typeof gateway, "requests" | "respond">;

/** The gateway is injected so tests and the flow inspector can drive the machine. */
export const requestsMachine = machine("requests", {
  create: (options: { gateway?: RequestsPort }) => {
    const { gateway: port = gateway } = options;
    return Actor({
      inputs: [
        refresh,
        respond,
        retry,
        acceptAll,
        confirmAcceptAll,
        cancelAcceptAll,
        holdDecline,
        undoDecline,
        declineSent,
        declineFailed,
        heldBeforeLoad,
        forgetLetIn,
        setSharing,
      ],
      internal: [loaded, loadFailed, responded, respondFailed, requestWasCancelled],
      outputs: [
        answerSent,
        allAccepted,
        requestsArrived,
        requestCancelledBeforeAnswer,
        declineHeld,
        declineNotSent,
      ],
      states: [
        requestsNotLoaded,
        loadingRequests,
        showingRequests,
        confirmingAcceptAll,
        sendingAnswers,
        couldNotLoadRequests,
        couldNotSendAnswer,
      ],
      initial: requestsNotLoaded,
      context: initialContext,
      setup: (m) => {
        const askedStates = [
          showingRequests,
          couldNotSendAnswer,
          sendingAnswers,
          loadingRequests,
          confirmingAcceptAll,
          couldNotLoadRequests,
        ] as const;
        // Decline, Undo and the held No finishing work in every state, so a tap on a toast is never lost.
        for (const at of askedStates) {
          m.state(at)
            /** The Admin tapped Decline: the card leaves the list at once, the state stays, and the toast offers Undo. */
            .on(holdDecline, {
              to: [],
              handler: (e, opts) => {
                const ctx = opts.context.get();
                const index = ctx.requests.findIndex((r) => sameKey(r, e.payload));
                const request = ctx.requests[index];
                if (!request) return {};
                opts.context.set({
                  ...ctx,
                  requests: removeRequestFromList(
                    ctx.requests,
                    e.payload.folderId,
                    e.payload.requesterKey,
                  ),
                  heldDeclines: [...ctx.heldDeclines, { request, index }],
                });
                return {
                  emit: [
                    declineHeld.create({
                      ...e.payload,
                      requestedAt: request.requestedAt,
                      requesterName: request.requesterName,
                    }),
                  ],
                };
              },
            })
            /** The switch on a card moves; nothing is saved until the Yes. */
            .on(setSharing, {
              to: [],
              handler: (changed, handlerOptions) => {
                const { isOn, ...key } = changed.payload;
                const current = handlerOptions.context.get();
                const sharing = { ...current.sharing, [keyOf(key)]: isOn };
                handlerOptions.context.set({ ...current, sharing });
                return {};
              },
            })
            /** The page changed: who was let in from it is forgotten. */
            .on(forgetLetIn, {
              to: [],
              handler: (_e, opts) => {
                const ctx = opts.context.get();
                if (ctx.letIn.length === 0) return {};
                opts.context.set({ ...ctx, letIn: [] });
                return {};
              },
            })
            /** Undo brings the card back at its old place; the state stays as it is, so nothing in flight is sent again. */
            .on(undoDecline, {
              to: [],
              handler: (e, opts) => {
                restoreHeld(opts.context, e.payload);
                return {};
              },
            })
            /** The held No could not be sent: the card comes back and the Admin is told. */
            .on(declineFailed, {
              to: [],
              handler: (e, opts) => {
                const held = restoreHeld(opts.context, e.payload);
                return held
                  ? { emit: [declineNotSent.create({ requesterName: held.request.requesterName })] }
                  : {};
              },
            })
            /** The held No is no longer held; it is forgotten and the state stays as it is. */
            .on(declineSent, {
              to: [],
              handler: (e, opts) => {
                const ctx = opts.context.get();
                opts.context.set({
                  ...ctx,
                  heldDeclines: ctx.heldDeclines.filter((h) => !sameKey(h.request, e.payload)),
                });
                return {};
              },
            });
        }
        for (const at of [requestsNotLoaded, ...askedStates]) {
          m.state(at)
            /** A No from before this page loaded is held again, its card hidden, until the load says whether it is still wanted. */
            .on(heldBeforeLoad, {
              to: [],
              handler: (arrived, handlerOptions) => {
                const current = handlerOptions.context.get();
                if (current.heldDeclines.some((h) => sameKey(h.request, arrived.payload.request))) {
                  return {};
                }
                handlerOptions.context.set({
                  ...current,
                  heldDeclines: [
                    ...current.heldDeclines,
                    { request: arrived.payload.request, index: current.requests.length },
                  ],
                });
                return {};
              },
            });
        }
        m.state(requestsNotLoaded)
          /** The first load starts and any old error is cleared. */
          .on(refresh, {
            to: [loadingRequests],
            handler: (_e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                error: null,
              });
              return { state: loadingRequests };
            },
          });
        for (const at of [showingRequests, couldNotSendAnswer]) {
          m.state(at)
            /** A reload starts. An answer that did not go through keeps its error, as the app reloads by itself too. */
            .on(refresh, {
              to: [loadingRequests],
              handler: (_e, { context }) => {
                const current = context.get();
                context.set({ ...current, notSent: withoutTheRest(current.notSent) });
                return { state: loadingRequests };
              },
            });
        }
        // A reload under way or failed keeps the list on screen, so a tap on it counts there too.
        for (const at of [
          showingRequests,
          couldNotSendAnswer,
          loadingRequests,
          couldNotLoadRequests,
        ]) {
          const isListOld = at === loadingRequests || at === couldNotLoadRequests;
          m.state(at)
            /** Sending the Yes starts and any earlier error is cleared. A reload it cuts short, or one that failed, runs again after the answer. */
            .on(respond, {
              to: [sendingAnswers],
              handler: (e, opts) => {
                const context = opts.context.get();
                const { letIn } = context;
                opts.context.set({
                  ...context,
                  letIn: [...letIn, e.payload],
                  error: null,
                  notSent: null,
                  reloadAsked: context.reloadAsked || isListOld,
                });
                const { folderId, requesterKey, role, requesterIdentity } = e.payload;
                return {
                  state: sendingAnswers.create({
                    folderId,
                    role,
                    next: requesterKey,
                    after: [],
                    sent: 0,
                    askedBy: { [requesterKey]: requesterIdentity },
                    isAcceptAll: false,
                  }),
                };
              },
            })
            /** Accept all opens the sheet with the people on screen at the tap who are still waiting in that album, and the role picked; with none, nothing happens. */
            .on(acceptAll, {
              to: [confirmingAcceptAll],
              handler: (e, opts) => {
                const ctx = opts.context.get();
                const keys = [...new Set(e.payload.requesterKeys)].filter((k) =>
                  ctx.requests.some(
                    (r) => r.folderId === e.payload.folderId && r.requesterKey === k,
                  ),
                );
                if (keys.length === 0) return {};
                opts.context.set({ ...ctx, error: null, notSent: withoutTheRest(ctx.notSent) });
                return {
                  state: confirmingAcceptAll.create({
                    folderId: e.payload.folderId,
                    requesterKeys: keys,
                    role: e.payload.role,
                    askedBy: Object.fromEntries(keys.map((k) => [k, e.payload.askedBy[k]])),
                  }),
                };
              },
            });
        }
        for (const at of [loadingRequests, sendingAnswers]) {
          m.state(at)
            /** A reload asked for now is remembered, so what is saved meanwhile is not missed. */
            .on(refresh, {
              to: [],
              handler: (_e, { context }) => {
                context.set({ ...context.get(), reloadAsked: true });
                return {};
              },
            });
        }
        m.state(confirmingAcceptAll)
          /** Accept on the sheet: the listed people are answered one by one. */
          .on(confirmAcceptAll, {
            to: [sendingAnswers, showingRequests],
            handler: (_e, opts) => {
              const { folderId, role, askedBy } = opts.state.payload;
              const ctx = opts.context.get();
              /** Only rows still on screen are answered; a row that left the list meanwhile is skipped. */
              const shown = ctx.requests
                .filter((r) => r.folderId === folderId)
                .map((r) => r.requesterKey);
              const requesterKeys = opts.state.payload.requesterKeys.filter((k) =>
                shown.includes(k),
              );
              const [next, ...after] = requesterKeys;
              if (next === undefined) return { state: showingRequests };
              const letIn = requesterKeys.map((requesterKey) => {
                return { folderId, requesterKey, requesterIdentity: askedBy[requesterKey] };
              });
              opts.context.set({ ...ctx, letIn: [...ctx.letIn, ...letIn], notSent: null });
              return {
                state: sendingAnswers.create({
                  folderId,
                  role,
                  next,
                  after,
                  sent: 0,
                  askedBy,
                  isAcceptAll: true,
                }),
              };
            },
          })
          /** Cancel on the sheet: nobody is answered, and the list reloads. */
          .on(cancelAcceptAll, {
            to: [loadingRequests],
            handler: () => ({ state: loadingRequests }),
          });
        m.state(couldNotLoadRequests)
          /** A reload after an error starts and the error message goes away. */
          .on(refresh, {
            to: [loadingRequests],
            handler: (_e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                error: null,
              });
              return { state: loadingRequests };
            },
          })
          /** Try again after an error: loading starts again and the error message goes away. */
          .on(retry, {
            to: [loadingRequests],
            handler: (_e, opts) => {
              opts.context.set({
                ...opts.context.get(),
                error: null,
              });
              return { state: loadingRequests };
            },
          });
        m.state(loadingRequests)
          /** Retry while the list reloads: the answer that did not go through is sent again, and the reload runs after it. */
          .on(retry, {
            to: [sendingAnswers],
            handler: (_e, { context }) => {
              const { notSent } = context.get();
              if (!notSent) return {};
              context.set({ ...context.get(), error: null, notSent: null, reloadAsked: true });
              return { state: sendingAnswers.create(notSent.answers) };
            },
          })
          /** The pending join requests are fetched; if that fails or returns nothing, loading fails and the person sees an error. */
          .effect({
            name: "loadingRequests",
            sends: [loaded, loadFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.requests(),
                done: (result) =>
                  result?.requests
                    ? loaded.create({
                        requests: result.requests,
                        declined: result.declined ?? [],
                      })
                    : loadFailed.create({ message: "requests returned no data" }),
                failed: ({ message }) => loadFailed.create({ message }),
              }),
          })
          /** The requests are shown, with the error of an answer that did not go through; asks not listed before are announced, except at the first load. A reload asked for meanwhile starts now. */
          .on(loaded, {
            to: [showingRequests, couldNotSendAnswer, loadingRequests],
            handler: (e, opts) => {
              const ctx = opts.context.get();
              // A held No stays held unless its person has asked again since: then the No is dropped and the new ask shows.
              const heldNow = ctx.heldDeclines.filter(
                (h) =>
                  !e.payload.requests.some(
                    (r) => sameKey(h.request, r) && isAskedAgain(r, { held: h.request }),
                  ),
              );
              const listed = e.payload.requests.filter(
                (r) => !heldNow.some((h) => sameKey(h.request, r)),
              );
              const fresh = listed.filter((r) => !ctx.requests.some((q) => sameAsk(q, r)));
              const notSent = stillNotSent(ctx, { requests: listed });
              opts.context.set({
                ...ctx,
                heldDeclines: heldNow,
                requests: listed,
                sharing: sharingOf(ctx, {
                  requests: [...listed, ...heldNow.map((h) => h.request)],
                }),
                declined: e.payload.declined,
                error: notSent?.message ?? null,
                loadedOnce: true,
                reloadAsked: false,
                notSent,
              });
              const shown = notSent ? couldNotSendAnswer.create(notSent.answers) : showingRequests;
              const following = ctx.reloadAsked ? loadingRequests : shown;
              if (ctx.loadedOnce && fresh.length > 0) {
                return { state: following, emit: [requestsArrived.create({ requests: fresh })] };
              }
              return { state: following };
            },
          })
          /** Loading failed: the person sees an error and can try again, unless a reload asked for meanwhile starts now. */
          .on(loadFailed, {
            to: [couldNotLoadRequests, loadingRequests],
            handler: (e, opts) => {
              const context = opts.context.get();
              if (context.reloadAsked) {
                opts.context.set({ ...context, reloadAsked: false });
                return { state: loadingRequests };
              }
              opts.context.set({ ...context, error: e.payload.message });
              return { state: couldNotLoadRequests };
            },
          });
        m.state(sendingAnswers)
          /** One answer is sent; if it cannot be sent, the machine hears why. */
          .effect({
            name: "sendingAnswers",
            sends: [responded, respondFailed, requestWasCancelled],
            fn: (input) => {
              const { folderId, next, role, askedBy } = input.state.payload;
              const isOn = input.context.get().sharing[keyOf(askerOf(input.state.payload))];
              // Unset: the phone goes by what is saved for somebody who is in the album already.
              const sharing = isOn === undefined ? [] : [!isOn];
              return askBackend(input, {
                ask: () => port.respond(folderId, next, true, role, askedBy[next], ...sharing),
                done: () => responded.create(),
                failed: ({ message, code }) =>
                  code === REQUEST_CANCELLED_CODE
                    ? requestWasCancelled.create()
                    : respondFailed.create({ message }),
              });
            },
          })
          /** The answer went through and that card leaves. One answer tells who it was for; Accept all goes on with the next person and tells how many are in after the last. */
          .on(responded, {
            to: [sendingAnswers, showingRequests, loadingRequests],
            handler: (_e, { context, state: { payload: answers } }) => {
              const asker = askerOf(answers);
              const request = context.get().requests.find((q) => sameKey(q, asker));
              const following = answerNext(context, { ...answers, sent: answers.sent + 1 });
              if (answers.isAcceptAll) return following;
              return {
                state: following.state,
                emit: [
                  answerSent.create({
                    folderId: answers.folderId,
                    requesterName: request?.requesterName ?? copy("requests.they"),
                    requesterIdentity: request?.requesterIdentity,
                    role: answers.role,
                  }),
                ],
              };
            },
          })
          /** The joiner cancelled and that card leaves. One answer tells the Admin who cancelled; Accept all skips them and counts only who got in. */
          .on(requestWasCancelled, {
            to: [sendingAnswers, showingRequests, loadingRequests],
            handler: (_e, { context, state: { payload: answers } }) => {
              const asker = askerOf(answers);
              const request = context.get().requests.find((q) => sameKey(q, asker));
              const following = answerNext(context, answers);
              if (answers.isAcceptAll) return following;
              const requesterName = request?.requesterName || copy("requests.they");
              return {
                state: following.state,
                emit: [requestCancelledBeforeAnswer.create({ requesterName })],
              };
            },
          })
          /** The answer did not go through: the person sees an error and the card stays, as do those after it. A reload asked for meanwhile starts now. */
          .on(respondFailed, {
            to: [couldNotSendAnswer, loadingRequests],
            handler: (e, { context, state: { payload: answers } }) => {
              const { message } = e.payload;
              const current = context.get();
              const notSent = { answers, message };
              if (current.reloadAsked) {
                const kept = withoutTheRest(notSent);
                context.set({ ...current, error: message, notSent: kept, reloadAsked: false });
                return { state: loadingRequests };
              }
              context.set({ ...current, error: message, notSent });
              return { state: couldNotSendAnswer.create(answers) };
            },
          });
        m.state(couldNotSendAnswer)
          /** Retry after a failed answer: the same answer is sent again, and Accept all carries on with the people still waiting. */
          .on(retry, {
            to: [sendingAnswers],
            handler: (_e, { context, state: { payload: answers } }) => {
              context.set({ ...context.get(), error: null, notSent: null });
              return { state: sendingAnswers.create(answers) };
            },
          });
      },
    });
  },
});

export const requestsActor = requestsMachine.create();

export type RequestsActor = ReturnType<typeof requestsMachine.create>;

export const requests = {
  state: () => nameOf(requestsActor.snapshot()),
  refresh: () => requestsActor.send(refresh.create()),
  accept: (
    folderId: string,
    requesterKey: string,
    role: "reader" | "member" = "member",
    requesterIdentity?: string,
  ) => requestsActor.send(respond.create({ folderId, requesterKey, role, requesterIdentity })),
  setSharing: (change: RequestKey & { isOn: boolean }) =>
    requestsActor.send(setSharing.create(change)),
  retry: () => requestsActor.send(retry.create()),
  forgetLetIn: () => requestsActor.send(forgetLetIn.create()),
  /** Decline leaves the card at once; the No is sent by `sendDecline` once the toast closes. */
  holdDecline: (folderId: string, requesterKey: string) =>
    requestsActor.send(holdDecline.create({ folderId, requesterKey })),
  undoDecline: (folderId: string, requesterKey: string) =>
    requestsActor.send(undoDecline.create({ folderId, requesterKey })),
  /** Sends a held No, then reloads so the kept line shows; if it cannot be sent the card comes back. With `requestedAt`, only the No to that ask: a No to a newer one has its own Undo. */
  sendDecline: async (folderId: string, requesterKey: string, requestedAt?: number) => {
    const held = requestsActor
      .snapshot()
      .context.heldDeclines.find((h) => sameKey(h.request, { folderId, requesterKey }));
    if (!held) return;
    if (requestedAt !== undefined && held.request.requestedAt !== requestedAt) return;
    const [error] = await gateway.respond(
      folderId,
      requesterKey,
      false,
      undefined,
      held.request.requesterIdentity,
      undefined,
      held.request,
    );
    if (error && codeOf(error) !== REQUEST_CANCELLED_CODE) {
      requestsActor.send(declineFailed.create({ folderId, requesterKey }));
      return;
    }
    requestsActor.send(declineSent.create({ folderId, requesterKey }));
    requests.refresh();
  },
  acceptAll: (sheet: AcceptAllSheet) => requestsActor.send(acceptAll.create(sheet)),
  confirmAcceptAll: () => requestsActor.send(confirmAcceptAll.create()),
  cancelAcceptAll: () => requestsActor.send(cancelAcceptAll.create()),
};

/** The requests Accept all answers in one album, as Viewers or as Collaborators (the same safety filter for both roles): invite-link asks only, not those whose name equals a saved friend's, not phones declined or removed earlier, in list order. */
export function acceptAllKeys(
  requests: (JoinRequest & { clash?: string })[],
  folderId: string,
): string[] {
  return requests
    .filter(
      (r) =>
        r.folderId === folderId &&
        r.viaInvite === true &&
        r.clash === undefined &&
        !r.declinedEarlier &&
        r.removedEarlier === undefined,
    )
    .map((r) => r.requesterKey);
}
