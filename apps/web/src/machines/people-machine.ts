import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import { gateway } from "../gateway";
import { buildPeople } from "../utils/people";
import type { PresenceClock } from "../utils/presence";
import { fatalErrorOf, runInvoke, stateNameOf } from "./actor-utils";
import { requests } from "./requests-machine";
import type { JoinRequest, SyncStatus } from "@justus/core";

/**
 * The People sheet: opened from the header chip, closed again, and the
 * Admin's Remove action. The members themselves come from the sync status;
 * pending requests from the requests machine.
 */

const PEOPLE_STATES = [
  "peopleSheetClosed",
  "showingPeople",
  "removingMember",
  "couldNotRemoveMember",
  "lettingViewerAddPhotos",
  "couldNotLetViewerAddPhotos",
  "makingViewer",
  "couldNotMakeViewer",
  "takingBackInvite",
  "couldNotTakeBackInvite",
  "puttingAskAway",
] as const;

/** The People sheet is hidden. */
const peopleSheetClosed = state("peopleSheetClosed")();
/** The People sheet is showing the album's members and anyone waiting to join. */
const showingPeople = state("showingPeople")();
/** The Admin has asked to remove someone and the sheet waits for that to finish. */
const removingMember = state("removingMember")();
/** Removing the member failed; the sheet stays open, says why, and the member stays in the album. */
const couldNotRemoveMember = state("couldNotRemoveMember")();
/** Saving that the Viewer can add photos; the buttons that change members wait. */
const lettingViewerAddPhotos = state("lettingViewerAddPhotos")();
/** It could not be saved; the person stays a Viewer and the sheet says why. */
const couldNotLetViewerAddPhotos = state("couldNotLetViewerAddPhotos")();
/** Saving that the Collaborator is a Viewer now; the sheet's buttons wait. */
const makingViewer = state("makingViewer")();
/** It could not be saved; the person stays a Collaborator and the sheet says why. */
const couldNotMakeViewer = state("couldNotMakeViewer")();
/** Taking back a friend's invite; the Cancel invite buttons wait. */
const takingBackInvite = state("takingBackInvite")();
/** The invite could not be taken back; the Invite card says why and the friend stays invited. */
const couldNotTakeBackInvite = state("couldNotTakeBackInvite")();

/** The person taps the people chip to see who is in the album. */
const openSheet = event("OPEN")();
/** The person closes the People sheet. */
const closeSheet = event("CLOSE")();
/** The Admin chooses to remove a member from the album. */
const removeMember = event("REMOVE_MEMBER")<{ folderId: string; memberKey: string }>();
/** The member was taken out of the album. */
const removed = event("REMOVED")();
/** The member could not be removed. */
const removeFailed = event("REMOVE_FAILED")<{ message: string }>();
/** The Admin lets a Viewer add photos. */
const letViewerAddPhotos = event("LET_VIEWER_ADD_PHOTOS")<{
  folderId: string;
  memberKey: string;
  name?: string;
}>();
/** The Viewer can add photos now. */
const viewerCanAddPhotos = event("VIEWER_CAN_ADD_PHOTOS")();
/** The Viewer could not be let add photos. */
const letViewerAddFailed = event("LET_VIEWER_ADD_FAILED")<{ message: string }>();

/** The Admin makes a Collaborator a Viewer. */
const makeViewer = event("MAKE_VIEWER")<{ folderId: string; memberKey: string }>();
/** The Collaborator is a Viewer now. */
const madeViewer = event("MADE_VIEWER")();
/** The Collaborator could not be made a Viewer. */
const makeViewerFailed = event("MAKE_VIEWER_FAILED")<{ message: string }>();

/** The Admin takes back the invite sent to one friend. */
const takeBackInvite = event("TAKE_BACK_INVITE")<{
  folderId: string;
  identity: string;
  name: string;
}>();
/** The invite is gone from the friend's side, or was already. */
const inviteTakenBack = event("INVITE_TAKEN_BACK")<{ gone: boolean }>();
/** The invite could not be taken back. */
const takeBackFailed = event("TAKE_BACK_FAILED")<{ message: string }>();

/** Saving that a Viewer's ask to add photos is put away; the buttons that change members wait. */
const puttingAskAway = state("puttingAskAway")<{
  folderId: string;
  memberKey: string;
  askedAt: number;
  name: string;
}>();

/** The Admin puts a Viewer's ask to add photos away. `askedAt` is the exact ask on screen. */
const putAskAway = event("PUT_ASK_AWAY")<{
  folderId: string;
  memberKey: string;
  askedAt: number;
  name: string;
}>();
/** The ask is put away, or it was already gone. */
const askPutAwaySaved = event("ASK_PUT_AWAY_SAVED")<{ gone: boolean }>();
/** The ask could not be put away. */
const askPutAwayFailed = event("PUT_ASK_AWAY_FAILED")<{ message: string }>();
/** The ask is put away; the view tells the Admin. */
const askPutAwayDone = event("ASK_PUT_AWAY")<{ folderId: string; name: string }>();
/** The ask could not be put away; the view tells the Admin. */
const askNotPutAway = event("ASK_NOT_PUT_AWAY")<{ folderId: string; name: string }>();

/** The person asks to see the invite QR code. */
const showQr = event("SHOW_QR")();

/** The Admin opens the sheet with the invite links. */
const openInvite = event("OPEN_INVITE")();
/** The Admin closes the sheet with the invite links. */
const closeInvite = event("CLOSE_INVITE")();
/** The phone refused to copy an invite link; `endsAt` names the link. */
const linkNotCopied = event("LINK_NOT_COPIED")<{ endsAt: number }>();
/** An invite link was copied. */
const linkCopied = event("LINK_COPIED")();

/** The sheet was just opened, so the latest join requests are worth fetching. */
const sheetOpened = event("SHEET_OPENED")();

/** The Viewer can add photos now; the view tells the Admin. */
const viewerLetAddPhotos = event("VIEWER_LET_ADD_PHOTOS")<{ name: string }>();

/** Letting a Viewer add photos from the album page failed; the view tells the Admin there. */
const albumPageLetFailed = event("ALBUM_PAGE_LET_FAILED")<{ folderId: string; name: string }>();

/** The Collaborator is a Viewer now; the view tells the Admin. */
const memberMadeViewer = event("MEMBER_MADE_VIEWER")<{ memberKey: string }>();

/** The member is out of the album; the view tells the Admin. */
const memberRemoved = event("MEMBER_REMOVED")<{ memberKey: string }>();

/** The invite is taken back; the view tells the Admin. `name` is empty when the friend has no saved name. */
const inviteWithdrawn = event("INVITE_WITHDRAWN")<{ name: string }>();

type PeopleContext = {
  pending: { folderId: string; memberKey: string; name?: string; closedSheet?: true } | null;
  error: string | null;
  qrShown: boolean;
  inviteShown: boolean;
  /** The end time of the link the invite sheet shows as text, because the phone refused to copy it. */
  uncopiedEndsAt?: number;
};
const nameOf = stateNameOf(PEOPLE_STATES);

/** Someone who can already add photos counts as done. */
function isAlreadyEnrolled(err: unknown) {
  const e = err as { code?: string; message?: string } | null;
  return e?.code === "justus.photos/already-enrolled" || /already enrolled/i.test(e?.message ?? "");
}

/** The friend's invite is already gone, so there is nothing left to take back. */
function isOfferGone(err: unknown) {
  return (err as { code?: string } | null)?.code === "justus.photos/offer-gone";
}

/** The ask was already answered or replaced, so there is nothing left to put away. */
function isAskGone(err: unknown) {
  return err instanceof Object && "code" in err && err.code === "justus.photos/ask-gone";
}

/** A change to the album's members or invites is being saved. */
export function peopleBusy(s: Snapshot<PeopleContext>): boolean {
  const state = nameOf(s);
  return (
    state === "removingMember" ||
    state === "lettingViewerAddPhotos" ||
    state === "makingViewer" ||
    state === "takingBackInvite" ||
    state === "puttingAskAway"
  );
}

/** The Viewer whose ask to add photos the Admin puts away, with the exact ask on screen. */
export interface AskToPutAway {
  memberKey: string;
  askedAt: number;
  name: string;
}

/** The People sheet view model as a pure function of the actor snapshot and
 * the values other machines own: the sync status, the join requests and the
 * saved friend names. */
export function peopleViewModel(
  s: Snapshot<PeopleContext>,
  deps: {
    status: SyncStatus | null;
    requests: JoinRequest[];
    friends: Record<string, string>;
    presence: PresenceClock;
  },
) {
  const state = nameOf(s);
  return {
    ...buildPeople(deps.status, deps.requests, deps.friends, deps.presence),
    open: state !== "peopleSheetClosed",
    busy: peopleBusy(s),
    qrShown: s.context.qrShown,
    inviteShown: s.context.inviteShown,
    uncopiedEndsAt: s.context.uncopiedEndsAt,
    error:
      fatalErrorOf(s)?.message ?? (state === "couldNotTakeBackInvite" ? null : s.context.error),
    isRemoveFailed: state === "couldNotRemoveMember",
    takeBackError: state === "couldNotTakeBackInvite" ? s.context.error : null,
    isAdmin: deps.status?.folder.role === "creator",
    folder: deps.status?.folder ?? null,
    myName: deps.status?.name ?? "",
  };
}

type PeoplePort = Pick<
  typeof gateway,
  "removeMember" | "makeMember" | "makeViewer" | "takeBackOffer" | "putAskAway"
>;

/** The Admin's removal runs through `gateway` so tests and the flow inspector can drive it. */
export const peopleMachine = machine("people", {
  create: (options: { gateway?: PeoplePort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [
        openSheet,
        closeSheet,
        removeMember,
        letViewerAddPhotos,
        makeViewer,
        takeBackInvite,
        showQr,
        openInvite,
        closeInvite,
        linkNotCopied,
        linkCopied,
        putAskAway,
      ],
      internal: [
        askPutAwaySaved,
        askPutAwayFailed,
        removed,
        removeFailed,
        viewerCanAddPhotos,
        letViewerAddFailed,
        madeViewer,
        makeViewerFailed,
        inviteTakenBack,
        takeBackFailed,
      ],
      outputs: [
        sheetOpened,
        viewerLetAddPhotos,
        albumPageLetFailed,
        memberMadeViewer,
        memberRemoved,
        inviteWithdrawn,
        askPutAwayDone,
        askNotPutAway,
      ],
      states: [
        peopleSheetClosed,
        showingPeople,
        removingMember,
        couldNotRemoveMember,
        lettingViewerAddPhotos,
        couldNotLetViewerAddPhotos,
        makingViewer,
        couldNotMakeViewer,
        takingBackInvite,
        couldNotTakeBackInvite,
        puttingAskAway,
      ],
      initial: peopleSheetClosed,
      context: { pending: null, error: null, qrShown: false, inviteShown: false } as PeopleContext,
      setup: (m) => {
        m.any()
          /** The invite sheet shows the link as text until it is copied or the sheet opens again. */
          .on(linkNotCopied, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), uncopiedEndsAt: e.payload.endsAt });
              return {};
            },
          })
          /** The link is copied, so the text is not needed any more. */
          .on(linkCopied, {
            handler: (_e, { context }) => {
              context.set({ ...context.get(), uncopiedEndsAt: undefined });
              return {};
            },
          });
        m.state(peopleSheetClosed)
          /** Opening the sheet clears any old error and asks for the latest join requests. */
          .on(openSheet, {
            to: [showingPeople],
            handler: (_e, opts) => {
              opts.context.set({ pending: null, error: null, qrShown: false, inviteShown: false });
              return { state: showingPeople, emit: [sheetOpened.create()] };
            },
          });
        for (const at of [
          showingPeople,
          couldNotRemoveMember,
          couldNotLetViewerAddPhotos,
          couldNotMakeViewer,
          couldNotTakeBackInvite,
        ]) {
          m.state(at)
            /** Closing the sheet hides it again. */
            .on(closeSheet, {
              to: [peopleSheetClosed],
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), qrShown: false, inviteShown: false });
                return { state: peopleSheetClosed };
              },
            })
            /** The person asks for the invite QR code; it stays up until the sheet closes. */
            .on(showQr, {
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), qrShown: true });
                return {};
              },
            })
            /** The Admin picks a member to remove; the sheet shows that it is working. */
            .on(removeMember, {
              to: [removingMember],
              handler: (e, opts) => {
                opts.context.set({ ...opts.context.get(), pending: e.payload, error: null });
                return { state: removingMember };
              },
            })
            /** The Admin lets a Viewer add photos; the sheet shows that it is working. */
            .on(letViewerAddPhotos, {
              to: [lettingViewerAddPhotos],
              handler: (e, opts) => {
                opts.context.set({ ...opts.context.get(), pending: e.payload, error: null });
                return { state: lettingViewerAddPhotos };
              },
            })
            /** The Admin makes a Collaborator a Viewer; the sheet shows that it is working. */
            .on(makeViewer, {
              to: [makingViewer],
              handler: (e, opts) => {
                opts.context.set({ ...opts.context.get(), pending: e.payload, error: null });
                return { state: makingViewer };
              },
            })
            /** The Admin puts a Viewer's ask away; the sheet stays open and shows that it is working. */
            .on(putAskAway, {
              to: [puttingAskAway],
              handler: (e, transition) => {
                const { folderId, memberKey, name } = e.payload;
                transition.context.set({
                  ...transition.context.get(),
                  pending: { folderId, memberKey, name },
                  error: null,
                });
                return { state: puttingAskAway.create(e.payload) };
              },
            });
        }
        for (const at of [peopleSheetClosed, showingPeople, couldNotTakeBackInvite]) {
          m.state(at)
            /** The Invite card is on the album page whether or not the sheet is open, so Cancel invite works from a closed sheet too; the machine shows that the invite is being taken back. */
            .on(takeBackInvite, {
              to: [takingBackInvite],
              handler: (e, opts) => {
                const { folderId, identity, name } = e.payload;
                opts.context.set({
                  ...opts.context.get(),
                  pending: { folderId, memberKey: identity, name },
                  error: null,
                });
                return { state: takingBackInvite };
              },
            });
        }
        m.state(peopleSheetClosed)
          /** The Admin lets a Viewer who asked add photos from the album page; the sheet stays closed. */
          .on(letViewerAddPhotos, {
            to: [lettingViewerAddPhotos],
            handler: (e, opts) => {
              const pending = { ...e.payload, closedSheet: true as const };
              opts.context.set({ ...opts.context.get(), pending, error: null });
              return { state: lettingViewerAddPhotos };
            },
          })
          /** The Admin puts a Viewer's ask away from the album page; the sheet stays closed. */
          .on(putAskAway, {
            to: [puttingAskAway],
            handler: (e, transition) => {
              const { folderId, memberKey, name } = e.payload;
              const pending = { folderId, memberKey, name, closedSheet: true as const };
              transition.context.set({ ...transition.context.get(), pending, error: null });
              return { state: puttingAskAway.create(e.payload) };
            },
          });
        m.state(puttingAskAway)
          /** The ask is put away on the Admin's drive. An ask that is already gone counts as done. */
          .effect({
            name: "puttingAskAway",
            sends: [askPutAwaySaved, askPutAwayFailed],
            fn: (input) => {
              const { folderId, memberKey, askedAt } = input.state.payload;
              return runInvoke(
                input.signal,
                async () => {
                  const [err] = await port.putAskAway(folderId, { memberKey, askedAt });
                  return isAskGone(err) ? [undefined, "gone"] : [err, "saved"];
                },
                (result) => input.emit(askPutAwaySaved.create({ gone: result === "gone" })),
                (message) => input.emit(askPutAwayFailed.create({ message })),
              );
            },
          })
          /** The ask is put away and the sheet, open or closed, shows the updated list. An ask that was already gone says nothing. */
          .on(askPutAwaySaved, {
            to: [showingPeople, peopleSheetClosed],
            handler: (e, opts) => {
              const { folderId, name } = opts.state.payload;
              const closedSheet = opts.context.get().pending?.closedSheet;
              opts.context.set({ ...opts.context.get(), pending: null });
              const next = closedSheet ? peopleSheetClosed : showingPeople;
              if (e.payload.gone) return { state: next };
              return { state: next, emit: [askPutAwayDone.create({ folderId, name })] };
            },
          })
          /** Saving failed: the sheet or the album page says so, and the ask stays on the card. */
          .on(askPutAwayFailed, {
            to: [showingPeople, peopleSheetClosed],
            handler: (_e, opts) => {
              const { folderId, name } = opts.state.payload;
              const closedSheet = opts.context.get().pending?.closedSheet;
              opts.context.set({ ...opts.context.get(), pending: null });
              return {
                state: closedSheet ? peopleSheetClosed : showingPeople,
                emit: [askNotPutAway.create({ folderId, name })],
              };
            },
          });
        for (const at of [lettingViewerAddPhotos, puttingAskAway]) {
          m.state(at)
            /** The sheet is opened while a change that belongs to the album page is still saving, so it stays open once saved. */
            .on(openSheet, {
              handler: (_e, opts) => {
                const pending = opts.context.get().pending;
                if (!pending?.closedSheet) return {};
                const { closedSheet: _closed, ...fromSheet } = pending;
                opts.context.set({
                  pending: fromSheet,
                  error: null,
                  qrShown: false,
                  inviteShown: false,
                });
                return { emit: [sheetOpened.create()] };
              },
            })
            /** The sheet is closed while a change that belongs to the album page is still saving, so the result is told on the album page. */
            .on(closeSheet, {
              handler: (_e, opts) => {
                const { pending, ...rest } = opts.context.get();
                opts.context.set({
                  ...rest,
                  pending: pending && { ...pending, closedSheet: true },
                  qrShown: false,
                  inviteShown: false,
                });
                return {};
              },
            });
        }
        for (const at of [
          showingPeople,
          couldNotRemoveMember,
          couldNotLetViewerAddPhotos,
          couldNotMakeViewer,
          couldNotTakeBackInvite,
          removingMember,
          lettingViewerAddPhotos,
          makingViewer,
          takingBackInvite,
          puttingAskAway,
        ]) {
          m.state(at)
            /** The Admin opens the invite links; a change that is still saving goes on. */
            .on(openInvite, {
              handler: (_e, opts) => {
                opts.context.set({
                  ...opts.context.get(),
                  inviteShown: true,
                  uncopiedEndsAt: undefined,
                });
                return {};
              },
            })
            /** The Admin closes the invite links; the QR code hides with them. */
            .on(closeInvite, {
              handler: (_e, opts) => {
                opts.context.set({ ...opts.context.get(), qrShown: false, inviteShown: false });
                return {};
              },
            });
        }
        m.state(takingBackInvite)
          /** The person asks for the invite QR code while an invite is being taken back; it stays up until the sheet closes. */
          .on(showQr, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), qrShown: true });
              return {};
            },
          })
          /** The friend's invite is taken back. An invite that is already gone counts as done. */
          .effect({
            name: "takingBackInvite",
            sends: [inviteTakenBack, takeBackFailed],
            fn: ({ signal, emit, context }) => {
              const pending = context.get().pending;
              if (!pending) {
                emit(takeBackFailed.create({ message: "no invite to take back" }));
                return;
              }
              return (async () => {
                try {
                  const [err] = await port.takeBackOffer(pending.folderId, pending.memberKey);
                  if (signal.aborted) return;
                  if (!err) emit(inviteTakenBack.create({ gone: false }));
                  else if (isOfferGone(err)) emit(inviteTakenBack.create({ gone: true }));
                  else emit(takeBackFailed.create({ message: err.message || "unknown error" }));
                } catch (e) {
                  if (signal.aborted) return;
                  emit(
                    takeBackFailed.create({ message: e instanceof Error ? e.message : String(e) }),
                  );
                }
              })();
            },
          })
          /** The invite is gone and the Invite card drops the friend's row; an invite that was already gone says nothing. */
          .on(inviteTakenBack, {
            to: [showingPeople],
            handler: (e, opts) => {
              const name = opts.context.get().pending?.name ?? "";
              opts.context.set({ ...opts.context.get(), pending: null, error: null });
              if (e.payload.gone) return { state: showingPeople };
              return { state: showingPeople, emit: [inviteWithdrawn.create({ name })] };
            },
          })
          /** Taking back failed: the Invite card says why and the friend stays invited. */
          .on(takeBackFailed, {
            to: [couldNotTakeBackInvite],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), pending: null, error: e.payload.message });
              return { state: couldNotTakeBackInvite };
            },
          });
        m.state(removingMember)
          /** The person asks for the invite QR code while a member is being removed; it stays up until the sheet closes. */
          .on(showQr, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), qrShown: true });
              return {};
            },
          })
          /** The member is taken out of the album. */
          .effect({
            name: "removingMember",
            sends: [removed, removeFailed],
            fn: ({ signal, emit, context }) => {
              const pending = context.get().pending;
              if (!pending) {
                emit(removeFailed.create({ message: "no member to remove" }));
                return;
              }
              return runInvoke(
                signal,
                () => port.removeMember(pending.folderId, pending.memberKey),
                () => emit(removed.create()),
                (message) => emit(removeFailed.create({ message })),
              );
            },
          })
          /** The member is gone and the sheet shows the updated list. */
          .on(removed, {
            to: [showingPeople],
            handler: (_e, opts) => {
              const pending = opts.context.get().pending;
              opts.context.set({ ...opts.context.get(), pending: null, error: null });
              if (!pending) return { state: showingPeople };
              return {
                state: showingPeople,
                emit: [memberRemoved.create({ memberKey: pending.memberKey })],
              };
            },
          })
          /** Removing failed: the sheet stays open and tells the person what went wrong, and the member stays in the album. */
          .on(removeFailed, {
            to: [couldNotRemoveMember],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), pending: null, error: e.payload.message });
              return { state: couldNotRemoveMember };
            },
          });
        m.state(lettingViewerAddPhotos)
          /** The person asks for the invite QR code while a Viewer is being let add photos; it stays up until the sheet closes. */
          .on(showQr, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), qrShown: true });
              return {};
            },
          })
          /** The Viewer is made a Collaborator. */
          .effect({
            name: "lettingViewerAddPhotos",
            sends: [viewerCanAddPhotos, letViewerAddFailed],
            fn: ({ signal, emit, context }) => {
              const pending = context.get().pending;
              if (!pending) {
                emit(letViewerAddFailed.create({ message: "no member to update" }));
                return;
              }
              return (async () => {
                try {
                  const [err] = await port.makeMember(pending.folderId, pending.memberKey);
                  if (signal.aborted) return;
                  if (!err || isAlreadyEnrolled(err)) emit(viewerCanAddPhotos.create());
                  else emit(letViewerAddFailed.create({ message: err.message || "unknown error" }));
                } catch (e) {
                  if (signal.aborted) return;
                  emit(
                    letViewerAddFailed.create({
                      message: e instanceof Error ? e.message : String(e),
                    }),
                  );
                }
              })();
            },
          })
          /** The Viewer can add photos. The open sheet shows the updated list; a closed one stays closed. */
          .on(viewerCanAddPhotos, {
            to: [showingPeople, peopleSheetClosed],
            handler: (_e, opts) => {
              const pending = opts.context.get().pending;
              opts.context.set({ ...opts.context.get(), pending: null, error: null });
              return {
                state: pending?.closedSheet ? peopleSheetClosed : showingPeople,
                emit: [viewerLetAddPhotos.create({ name: pending?.name ?? "" })],
              };
            },
          })
          /** Saving failed and the person stays a Viewer. The open sheet says why; from the album page, with the sheet closed, the view is told. */
          .on(letViewerAddFailed, {
            to: [couldNotLetViewerAddPhotos, peopleSheetClosed],
            handler: (e, opts) => {
              const pending = opts.context.get().pending;
              if (pending?.closedSheet) {
                opts.context.set({ ...opts.context.get(), pending: null, error: null });
                const { folderId, name = "" } = pending;
                return {
                  state: peopleSheetClosed,
                  emit: [albumPageLetFailed.create({ folderId, name })],
                };
              }
              opts.context.set({ ...opts.context.get(), pending: null, error: e.payload.message });
              return { state: couldNotLetViewerAddPhotos };
            },
          });
        m.state(makingViewer)
          /** The person asks for the invite QR code while a Collaborator is being made a Viewer; it stays up until the sheet closes. */
          .on(showQr, {
            handler: (_e, opts) => {
              opts.context.set({ ...opts.context.get(), qrShown: true });
              return {};
            },
          })
          /** The Collaborator is made a Viewer. */
          .effect({
            name: "makingViewer",
            sends: [madeViewer, makeViewerFailed],
            fn: ({ signal, emit, context }) => {
              const pending = context.get().pending;
              if (!pending) {
                emit(makeViewerFailed.create({ message: "no member to update" }));
                return;
              }
              return runInvoke(
                signal,
                () => port.makeViewer(pending.folderId, pending.memberKey),
                () => emit(madeViewer.create()),
                (message) => emit(makeViewerFailed.create({ message })),
              );
            },
          })
          /** The Collaborator is a Viewer and the sheet shows the updated row. */
          .on(madeViewer, {
            to: [showingPeople],
            handler: (_e, opts) => {
              const memberKey = opts.context.get().pending?.memberKey ?? "";
              opts.context.set({ ...opts.context.get(), pending: null, error: null });
              return { state: showingPeople, emit: [memberMadeViewer.create({ memberKey })] };
            },
          })
          /** Saving failed: the sheet stays open and says why, and the person stays a Collaborator. */
          .on(makeViewerFailed, {
            to: [couldNotMakeViewer],
            handler: (e, opts) => {
              opts.context.set({ ...opts.context.get(), pending: null, error: e.payload.message });
              return { state: couldNotMakeViewer };
            },
          });
      },
    });
  },
});

export const peopleActor = peopleMachine.create();

export type PeopleActor = ReturnType<typeof peopleMachine.create>;

/** Opening the People sheet asks for the latest join requests. */
export function wirePeopleToRequests(people: PeopleActor, target: { refresh(): void }): () => void {
  return people.on("output", {
    fn: (e) => {
      if (e.type === "SHEET_OPENED") target.refresh();
    },
  });
}

wirePeopleToRequests(peopleActor, requests);

export const people = {
  makeViewer: (folderId: string, memberKey: string) =>
    peopleActor.send(makeViewer.create({ folderId, memberKey })),
  open: () => peopleActor.send(openSheet.create()),
  close: () => peopleActor.send(closeSheet.create()),
  showQr: () => peopleActor.send(showQr.create()),
  openInvite: () => peopleActor.send(openInvite.create()),
  closeInvite: () => peopleActor.send(closeInvite.create()),
  linkNotCopied: (endsAt: number) => peopleActor.send(linkNotCopied.create({ endsAt })),
  linkCopied: () => peopleActor.send(linkCopied.create()),
  takeBackInvite: (folderId: string, identity: string, name: string) =>
    peopleActor.send(takeBackInvite.create({ folderId, identity, name })),
  remove: (folderId: string, memberKey: string) =>
    peopleActor.send(removeMember.create({ folderId, memberKey })),
  letViewerAddPhotos: (folderId: string, memberKey: string, name?: string) =>
    peopleActor.send(letViewerAddPhotos.create({ folderId, memberKey, name })),
  putAskAway: (folderId: string, ask: AskToPutAway) =>
    peopleActor.send(putAskAway.create({ folderId, ...ask })),
};
