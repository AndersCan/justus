import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import { gateway } from "../gateway";
import { buildPeople } from "../utils/people";
import type { PresenceClock } from "../utils/presence";
import { askBackend, fatalErrorOf, type Reply, type Why } from "./actor-utils";
import type { JoinRequest, SetSharingArgs, SyncStatus } from "@justus/core";

/**
 * The Admin's changes to the people of an album, one at a time, and which part of the invite
 * sheet is open. The members themselves come from the sync status; pending requests from the
 * requests machine. Which page is on screen is the router's to know.
 */

type AboutMember = { folderId: string; memberKey: string };
/** The Viewer whose ask to add photos the Admin puts away, with the exact ask on screen. */
type AskToPutAway = { memberKey: string; askedAt: number; name: string };
/** One change: each kind carries exactly the data it needs. A `name` is empty when the person has none saved. */
export type PeopleChange =
  | (AboutMember & { kind: "remove" })
  | (AboutMember & { kind: "makeViewer" })
  | (AboutMember & { kind: "letAdd"; name?: string })
  | (AboutMember & { kind: "setSharing"; isOn: boolean })
  | (AskToPutAway & { kind: "putAskAway"; folderId: string })
  | { kind: "takeBackInvite"; folderId: string; identity: string; name: string };
type FailedChange = PeopleChange & { message: string };

/** Nothing is being saved. */
const resting = state("resting")();
/** One change is being saved: a member is removed, made a Viewer or let add photos, Sharing is turned on or off for them, an invite is taken back, or an ask to add photos is put away. The buttons that change people wait. */
const savingChange = state("savingChange")<PeopleChange>();
/** The change was not saved: the album's people stay as they were, and its People page says why. */
const changeNotSaved = state("changeNotSaved")<FailedChange>();

/** The Admin changes who is in an album or what they can do, or confirmed doing so; `kind` says which change. */
const changePeople = event("CHANGE_PEOPLE")<PeopleChange>();
/** The change is saved. `isGone`: the invite or the ask was already gone, so there is nothing to tell. */
const changeSaved = event("CHANGE_SAVED")<{ isGone: boolean }>();
/** The change could not be saved. */
const peopleChangeFailed = event("PEOPLE_CHANGE_FAILED")<{ message: string }>();
/** The Admin left the album's People page, or was told about the failure on another page. */
const forgetFailure = event("FORGET_FAILURE")<{ folderId: string }>();

/** What the invite sheet shows: the link, how long it works, or its QR code. */
export type InvitePart = "link" | "time" | "qr";

/** The Admin opens another part of the invite sheet, or goes back to the link. */
const showInvitePart = event("SHOW_INVITE_PART")<{ part: InvitePart }>();
/** The Admin opens the sheet with the invite links. */
const openInvite = event("OPEN_INVITE")();
/** The Admin closes the sheet with the invite links, or leaves the page it is on. */
const closeInvite = event("CLOSE_INVITE")();
/** The phone refused to copy an invite link; `endsAt` names the link. */
const linkNotCopied = event("LINK_NOT_COPIED")<{ endsAt: number }>();
/** An invite link was copied. */
const linkCopied = event("LINK_COPIED")();

/** The change is saved; the view tells the Admin. */
const peopleChanged = event("PEOPLE_CHANGED")<PeopleChange>();
/** The change was not saved; the view tells the Admin when its People page does not. */
const peopleNotChanged = event("PEOPLE_NOT_CHANGED")<PeopleChange>();

type PeopleContext = {
  /** The part of the invite sheet on screen; missing while the sheet is closed. */
  invitePart?: InvitePart | undefined;
  /** The end time of the link the invite sheet shows as text, because the phone refused to copy it. */
  uncopiedEndsAt?: number | undefined;
};

type PeoplePort = Pick<
  typeof gateway,
  "removeMember" | "makeMember" | "makeViewer" | "setSharing" | "takeBackOffer" | "putAskAway"
>;

/** Makes one change. */
function callFor(port: PeoplePort, change: PeopleChange): Promise<Reply<unknown>> {
  const { folderId } = change;
  if (change.kind === "takeBackInvite") return port.takeBackOffer(folderId, change.identity);
  const { memberKey } = change;
  if (change.kind === "remove") return port.removeMember(folderId, memberKey);
  if (change.kind === "makeViewer") return port.makeViewer(folderId, memberKey);
  if (change.kind === "letAdd") return port.makeMember(folderId, memberKey);
  if (change.kind === "setSharing") {
    return port.setSharing({ folderId, memberKey, isOn: change.isOn });
  }
  return port.putAskAway(folderId, { memberKey, askedAt: change.askedAt });
}

/** The error of a change that has nothing left to do: the invite was taken back or answered, or the ask was answered or replaced. */
const GONE_CODES: Partial<Record<PeopleChange["kind"], string>> = {
  takeBackInvite: "justus.photos/offer-gone",
  putAskAway: "justus.photos/ask-gone",
};

/** What a failed call means for the change. Someone who can already add photos, and an invite or ask that is gone, count as done. */
function endOfFailed(change: PeopleChange, why: Why) {
  const { code, message } = why;
  const isEnrolled = code === "justus.photos/already-enrolled" || /already enrolled/i.test(message);
  if (change.kind === "letAdd" && isEnrolled) return changeSaved.create({ isGone: false });
  if (code === GONE_CODES[change.kind]) return changeSaved.create({ isGone: true });
  return peopleChangeFailed.create({ message: message || "unknown error" });
}

/** A change to the album's members or invites is being saved. */
export function peopleBusy(s: Snapshot<PeopleContext>): boolean {
  return s.path[0] === savingChange.name;
}

/** The change that was not saved, if it is about this album: another album's page says nothing about it. */
function failedIn(s: Snapshot<PeopleContext>, folderId: string | undefined) {
  if (s.path[0] !== changeNotSaved.name) return undefined;
  const failed = s.payload as FailedChange;
  return failed.folderId === folderId ? failed : undefined;
}

/** The People page's view model as a pure function of the actor snapshot and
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
  const failed = failedIn(s, deps.status?.folder.id);
  // An invite has its own place for the error, and an ask that was not put away is told in a toast.
  const isInvite = failed?.kind === "takeBackInvite";
  const memberError = isInvite || failed?.kind === "putAskAway" ? undefined : failed?.message;
  return {
    ...buildPeople(deps.status, deps.requests, deps.friends, deps.presence),
    busy: peopleBusy(s),
    invitePart: s.context.invitePart,
    uncopiedEndsAt: s.context.uncopiedEndsAt,
    error: fatalErrorOf(s)?.message ?? memberError ?? null,
    isRemoveFailed: failed?.kind === "remove",
    /** The person whose Sharing was not changed, for their sheet. */
    sharingNotChanged: failed?.kind === "setSharing" ? failed : undefined,
    takeBackError: isInvite ? failed.message : null,
    isAdmin: deps.status?.folder.role === "creator",
    folder: deps.status?.folder ?? null,
    myName: deps.status?.name ?? "",
  };
}

/** The Admin's changes run through `gateway` so tests and the flow inspector can drive them. */
export const peopleMachine = machine("people", {
  create: (options: { gateway?: PeoplePort }) => {
    const port = options.gateway ?? gateway;
    return Actor({
      inputs: [
        changePeople,
        forgetFailure,
        showInvitePart,
        openInvite,
        closeInvite,
        linkNotCopied,
        linkCopied,
      ],
      internal: [changeSaved, peopleChangeFailed],
      outputs: [peopleChanged, peopleNotChanged],
      states: [resting, savingChange, changeNotSaved],
      initial: resting,
      context: {} as PeopleContext,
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
          })
          /** The Admin opens the invite links, on the page or on the way to it; a change that is still saving goes on. */
          .on(openInvite, {
            handler: (_e, { context }) => {
              context.set({ invitePart: "link" });
              return {};
            },
          })
          /** The Admin opens the time or the QR code, or goes back to the link; a closed sheet stays closed. */
          .on(showInvitePart, {
            handler: (e, { context }) => {
              const current = context.get();
              if (current.invitePart === undefined) return {};
              context.set({ ...current, invitePart: e.payload.part });
              return {};
            },
          })
          /** The invite sheet closes, whatever part it shows. */
          .on(closeInvite, {
            handler: (_e, { context }) => {
              context.set({ ...context.get(), invitePart: undefined });
              return {};
            },
          });
        for (const at of [resting, changeNotSaved]) {
          m.state(at)
            /** The Admin changes one thing; the buttons that change people wait until it is saved. */
            .on(changePeople, {
              to: [savingChange],
              handler: (e) => ({ state: savingChange.create(e.payload) }),
            });
        }
        m.state(savingChange)
          /** The change is saved on the Admin's drive. */
          .effect({
            name: "savingChange",
            sends: [changeSaved, peopleChangeFailed],
            fn: (input) => {
              const change = input.state.payload;
              return askBackend(input, {
                ask: () => callFor(port, change),
                done: () => changeSaved.create({ isGone: false }),
                failed: (why) => endOfFailed(change, why),
              });
            },
          })
          /** The change is saved and the view is told; an invite or ask that was already gone says nothing. */
          .on(changeSaved, {
            to: [resting],
            handler: (e, opts) => {
              if (e.payload.isGone) return { state: resting };
              return { state: resting, emit: [peopleChanged.create(opts.state.payload)] };
            },
          })
          /** Saving failed: the reason is kept for the album's People page, and the view is told. */
          .on(peopleChangeFailed, {
            to: [changeNotSaved],
            handler: (e, opts) => {
              const change = opts.state.payload;
              return {
                state: changeNotSaved.create({ ...change, message: e.payload.message }),
                emit: [peopleNotChanged.create(change)],
              };
            },
          });
        m.state(changeNotSaved)
          /** The failure is not shown again. One about another album waits for that album's page. */
          .on(forgetFailure, {
            to: [resting],
            handler: (e, opts) =>
              e.payload.folderId === opts.state.payload.folderId ? { state: resting } : {},
          });
      },
    });
  },
});

export const peopleActor = peopleMachine.create();

function change(what: PeopleChange) {
  peopleActor.send(changePeople.create(what));
}

export const people = {
  makeViewer: (folderId: string, memberKey: string) =>
    change({ kind: "makeViewer", folderId, memberKey }),
  setSharing: (args: SetSharingArgs) => change({ kind: "setSharing", ...args }),
  /** The People page is left: its error and its invite sheet are not there on the next visit. */
  leavePage: (folderId: string) => {
    peopleActor.send(forgetFailure.create({ folderId }));
    peopleActor.send(closeInvite.create());
  },
  forgetFailure: (folderId: string) => peopleActor.send(forgetFailure.create({ folderId })),
  showInvitePart: (part: InvitePart) => peopleActor.send(showInvitePart.create({ part })),
  openInvite: () => peopleActor.send(openInvite.create()),
  closeInvite: () => peopleActor.send(closeInvite.create()),
  linkNotCopied: (endsAt: number) => peopleActor.send(linkNotCopied.create({ endsAt })),
  linkCopied: () => peopleActor.send(linkCopied.create()),
  takeBackInvite: (folderId: string, identity: string, name: string) =>
    change({ kind: "takeBackInvite", folderId, identity, name }),
  remove: (folderId: string, memberKey: string) => change({ kind: "remove", folderId, memberKey }),
  letViewerAddPhotos: (folderId: string, memberKey: string, name?: string) =>
    change({ kind: "letAdd", folderId, memberKey, ...(name !== undefined && { name }) }),
  putAskAway: (folderId: string, ask: AskToPutAway) =>
    change({ kind: "putAskAway", folderId, ...ask }),
};
