import { Actor, event, state, machine } from "@mantaq/core";
import type { Clock } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import { runInvoke } from "../actor-utils";
import { ownerShown, parseInviteLink } from "../../utils/invite-link";
import type { JoinInvite } from "../../utils/invite-link";
import type { KeepAllChoice, LinkOffWhy } from "@justus/core";

import { copy } from "../../copy/copy";
/**
 * The joiner's screens, from opening an invite link to the Admin's answer.
 * The link carries no album key; the key arrives only if the Admin accepts.
 */

/** An open invite as the join screens hold it: the link's invite plus the names the
 * Admin's phone gave. "" until it has, from a received answer. */
export type JoinScreen = JoinInvite & { album: string; ownerName: string };

/** What the app already knows about a link's invite code. */
export type Known =
  | { kind: "new" }
  | { kind: "own"; folderId: string }
  | { kind: "member"; folderId: string }
  | { kind: "waiting" }
  /** An earlier request through this code was told the link no longer works; `why` is the reason when the Admin's phone gave one. */
  | { kind: "stopped"; why?: LinkOffWhy };

/** A request this phone already made, as the albums list shows it. */
export type AskSummary = {
  code: string;
  owner: string;
  albumName: string;
  ownerName: string;
  askedAt: number;
  status: "waiting" | "declined" | "linkOff";
  why?: LinkOffWhy;
  /** The end time of the link this ask was made with, when it named one. */
  linkEnd?: number;
  /** The album's name as the link gave it; shown until the Admin's phone sends its own. */
  linkAlbum?: string;
  whoMustUpdate?: "you";
  /** Set once the Admin accepted, while the album is not on this phone yet. */
  accepted?: "gettingAlbum" | "cannotOpen";
  /** True when this ask was made again after a No through the same link. */
  declinedEarlier?: boolean;
};

/** What stands between a request and its album: the Admin's answer, an update on this phone, the album on its way, or a join that failed. */
export type RequestStep = "adminToAccept" | "youToUpdate" | "gettingAlbum" | "cannotOpen";

export function requestStep(
  ask: { whoMustUpdate?: "you"; accepted?: "gettingAlbum" | "cannotOpen" } | undefined,
): RequestStep {
  if (ask?.accepted !== undefined) return ask.accepted;
  return ask?.whoMustUpdate === "you" ? "youToUpdate" : "adminToAccept";
}

/** Sends the request; resolves `[error, result]` like the gateway. */
export type JoinPort = {
  /** `keepAll` is set only when the person chose in the sheet; missing keeps an earlier choice. */
  ask(invite: JoinInvite & { keepAll?: KeepAllChoice }): Promise<[unknown, unknown]>;
  /** Reads whether the owner turned this link off; `[error, { turnedOff }]`. */
  checkLink?(invite: JoinInvite): Promise<[unknown, unknown]>;
};

export const GARBLED_LINK = copy("join_request.that_invite_doesn_t_look");
export const oldLinkMessage = (ownerName: string) =>
  copy("join_request.this_link_no_longer_works", { ownerName: ownerShown(ownerName, "mid") });
export const EXPIRED_LINK = copy("join_request.this_invite_link_has_expired");
export const expiredBody = (owner: string) =>
  copy("join_request.ask_for_a_new_one", { owner: ownerShown(owner, "mid") });
export const SEND_FAILED = copy("join_request.couldn_t_send_your_request");

interface OwnerNames {
  /** The name as a sentence starts. */
  start: string;
  /** The name inside a sentence. */
  mid: string;
}

function turnedOffLine(owner: OwnerNames): string {
  const turnedOff = copy("join_request.owner_turned_off_this_link", { owner: owner.start });
  const askForNew = copy("join_request.ask_owner_for_a_new_link", { owner: owner.mid });
  return `${turnedOff} ${askForNew}`;
}

function replacedLine(owner: OwnerNames): string {
  const turnedOff = copy("join_request.owner_turned_off_this_link", { owner: owner.start });
  const askForTheNew = copy("join_request.ask_owner_for_the_new_link", { owner: owner.mid });
  return `${turnedOff} ${askForTheNew}`;
}

function albumDeletedLine(owner: OwnerNames): string {
  const deleted = copy("join_request.owner_deleted_this_album", { owner: owner.start });
  const nothingToJoin = copy("join_request.nothing_to_join_any_more");
  return `${deleted} ${nothingToJoin}`;
}

const STOPPED_LINES = new Map<LinkOffWhy | undefined, (owner: OwnerNames) => string>([
  ["turnedOff", turnedOffLine],
  ["ended", turnedOffLine],
  ["replaced", replacedLine],
  ["albumDeleted", albumDeletedLine],
]);

/** The one line under the paste box for a link that stopped working: what happened, then what to do. */
export function stoppedLine(why: LinkOffWhy | undefined, ownerName: string): string {
  const line = STOPPED_LINES.get(why);
  if (line) {
    return line({ start: ownerShown(ownerName, "start"), mid: ownerShown(ownerName, "mid") });
  }
  const stopped =
    why === "expired" ? EXPIRED_LINK : copy("join_request.this_invite_link_no_longer");
  const askForNew = expiredBody(ownerName);
  return `${stopped} ${askForNew}`;
}

/** No invite is open. */
const noInviteOpen = state("noInviteOpen")();
/** The first-run welcome is on screen and no invite link is waiting. */
const showingWelcome = state("showingWelcome")();
/** What came during the welcome: a usable link, or the line about one that is not. */
export type HeldLink = JoinInvite | { problem: string };
/** An invite link arrived during the welcome. No sheet shows; the question, or what is wrong with the link, shows when the name is saved. */
const holdingInviteUntilWelcomeEnds = state("holdingInviteUntilWelcomeEnds")<HeldLink>();
/** The opened text is not a link that works; the reason shows under the paste box. */
const showingLinkProblem = state("showingLinkProblem")();
/** The paste box is empty: steps for copying the link from the chat show under it, as help. */
const showingHowToCopy = state("showingHowToCopy")();
/** "Checking <owner>'s link…": the owner's phone is asked whether the link was turned off, for at most a few seconds. Nothing is sent. */
const checkingLink = state("checkingLink")<JoinScreen>();
/** The paste box's button reads "Checking the link…": the owner's phone is asked whether the link was turned off, for at most a few seconds. No sheet; nothing is sent. */
const checkingPastedLink = state("checkingPastedLink")<JoinScreen>();
/** The declined request goes out again; the declined screen stays. */
const sendingRequestAgain = state("sendingRequestAgain")<JoinScreen>();
/** "Join <album>?" is on screen. No photos, no counts. */
const decidingToAsk = state("decidingToAsk")<JoinScreen>();
/** The request is being sent; the buttons are disabled. */
const sendingRequest = state("sendingRequest")<JoinScreen & { keepAll?: KeepAllChoice }>();
/** "Waiting for <owner> to accept." Shown with no timer until an answer comes. */
const waitingForAdminToAccept = state("waitingForAdminToAccept")<JoinScreen>();
/** This phone's Justus is older than the Admin's: "Update Justus to join <album>". The request stays and goes out once both match. */
const waitingForYouToUpdate = state("waitingForYouToUpdate")<JoinScreen>();
/** "<owner> accepted." The album is on its way to this phone; it opens by itself once it is here. */
const gettingAcceptedAlbum = state("gettingAcceptedAlbum")<JoinScreen>();
/** "Couldn't join <album>." The Admin accepted, but this phone cannot open the album and a retry does not help: they need a new link. */
const acceptedButCannotOpen = state("acceptedButCannotOpen")<JoinScreen>();
/** The screens of a request that is still on this phone and not turned down. */
const pendingStates = [
  waitingForAdminToAccept,
  waitingForYouToUpdate,
  gettingAcceptedAlbum,
  acceptedButCannotOpen,
] as const;
/** "<owner> didn't accept." OK takes the request off this phone; the link can be asked through again. */
const declinedByAdmin = state("declinedByAdmin")<JoinScreen>();
/** "<owner> didn't accept this time either." Only Close: the request comes off this phone. */
const declinedTwiceByAdmin = state("declinedTwiceByAdmin")<JoinScreen>();
/** The link's end time has passed; nothing is sent. */
const linkExpired = state("linkExpired")<JoinScreen>();
/** "<owner> turned off this link." The request was not answered; "Ask <owner> for a new link if you still want to join." */
const linkTurnedOffByAdmin = state("linkTurnedOffByAdmin")<JoinScreen>();
/** The Admin ended it; reads "<owner> turned off this link." The request was not answered; "Ask <owner> for a new link if you still want to join." */
const linkEndedByAdmin = state("linkEndedByAdmin")<JoinScreen>();
/** The Admin replaced it; reads "<owner> turned off this link." The request was not answered; "Ask <owner> for the new link." */
const linkReplacedByAdmin = state("linkReplacedByAdmin")<JoinScreen>();
/** "<owner> deleted this album." "There is nothing to join any more." */
const albumDeletedByAdmin = state("albumDeletedByAdmin")<JoinScreen>();
/** "This link no longer works. Ask <owner> for a new invite link." The Admin's phone gave no reason (an older Justus, or a link turned off before reasons were kept). */
const linkStoppedForUnknownReason = state("linkStoppedForUnknownReason")<JoinScreen>();
const stoppedStates = [
  linkTurnedOffByAdmin,
  linkEndedByAdmin,
  linkReplacedByAdmin,
  albumDeletedByAdmin,
  linkStoppedForUnknownReason,
] as const;
/** The Admin accepted this phone just now; the app opens the album and says so. Not final: this screen machine takes the next link. */
const joinedAlbum = state("joinedAlbum")<{ folderId: string }>();
/** How long the quiet "You're now in" line stays under the album title. */
const JOINED_LINE_MS = 10_000;
/** A link to an album this phone is already in: the app opens it. */
const alreadyInAlbum = state("alreadyInAlbum")<{ folderId: string }>();

/** The screen of a request that is still on this phone and not turned down. */
function pendingScreen(step: RequestStep, invite: JoinScreen) {
  if (step === "youToUpdate") return waitingForYouToUpdate.create(invite);
  if (step === "gettingAlbum") return gettingAcceptedAlbum.create(invite);
  if (step === "cannotOpen") return acceptedButCannotOpen.create(invite);
  return waitingForAdminToAccept.create(invite);
}

/** What the next screen is chosen from. */
type ScreenChoice =
  /** A link opened, or held through the welcome. */
  | { kind: "link"; invite: JoinInvite }
  /** A link under the paste box: problems show under the box, no sheet. */
  | { kind: "pastedLink"; invite: JoinInvite }
  /** Text that is not a usable link, with the line under the box. */
  | { kind: "linkProblem"; error: string }
  /** A tapped request row. */
  | { kind: "request"; ask: AskSummary }
  /** A request that went out or moved on. */
  | { kind: "pending"; step: RequestStep; invite: JoinScreen }
  | { kind: "accepted"; folderId: string }
  | { kind: "declined"; invite: JoinScreen }
  | { kind: "linkOff"; invite: JoinScreen; why?: LinkOffWhy };
/** Picks the screen for an opened or pasted link, a tapped request row, a link held through the welcome, or an answer from the Admin. Never on screen: left in the step that entered it. */
const choosingWhichScreenToShow = state("choosingWhichScreenToShow")<ScreenChoice>();
/** The screen to show is picked from choosingWhichScreenToShow's payload. */
const screenChosen = event("screenChosen")();

/** The first-run welcome opened on this phone. */
export const welcomeStarted = event("welcomeStarted")();
/** The person finished the welcome: their name is saved. */
export const welcomeEnded = event("welcomeEnded")();
/** The joiner tapped Paste with nothing copied. */
export const pasteFoundNothing = event("pasteFoundNothing")();
/** The joiner opens a link or pastes text. */
export const openLink = event("openLink")<{ text: string }>();
/** The joiner taps a request row in the albums list. */
export const reopenRequest = event("reopenRequest")<{ ask: AskSummary }>();
/** The joiner taps "Join" under the paste box. */
export const askWithPastedLink = event("askWithPastedLink")<{ text: string }>();
/** The joiner moved on from the album page the accept opened: they left it, or opened a photo on it. The line saying they were let in goes. */
export const joinerMovedOn = event("joinerMovedOn")();
/** The line saying they were let in has been up for its time: it goes by itself. */
const joinedLineRanOut = event("joinedLineRanOut")();
/** The joiner changed the text in the paste box. */
export const linkEdited = event("linkEdited")();
/** The joiner taps "Join". */
export const askToJoin = event("askToJoin")<{ keepAll: KeepAllChoice }>();
/** The joiner taps "Not now". */
export const notNow = event("notNow")();
/** The joiner closes the waiting screen; the request stays. */
export const closeWaiting = event("closeWaiting")();
/** The joiner taps "Not now" on the declined screen, or "Close" on the declined-twice screen. */
export const dismissDecline = event("dismissDecline")();
/** The joiner taps "Try again" on the declined screen. */
export const askAgain = event("askAgain")();
/** The joiner taps OK on the expired screen. */
export const dismissExpired = event("dismissExpired")();
/** The joiner taps "Cancel request" on the waiting screen. */
export const cancelRequest = event("cancelRequest")();
/** The joiner closes a stopped-link screen; a dead request leaves Waiting to join. */
export const closeStoppedLink = event("closeStoppedLink")();
/** This phone's request changed: the phones compared Justus versions, the Admin's phone sent the names, or the Admin accepted and the album is on its way or cannot be opened. */
export const requestChanged = event("requestChanged")<{
  code: string;
  step: RequestStep;
  /** Only once the Admin's phone sent them. */
  names?: { album: string; ownerName: string };
}>();
/** The owner's answer, as the push carries it. */
export type RequestAnswer =
  | { code: string; answer: "accepted"; folderId?: string }
  | { code: string; answer: "declined" }
  | { code: string; answer: "linkOff"; why?: LinkOffWhy };
/** The owner's answer reached this phone. */
export const requestAnswered = event("requestAnswered")<RequestAnswer>();

/** The owner's phone answered whether the link is turned off; any failure reads as not off. */
const linkChecked = event("linkChecked")<{ turnedOff: boolean }>();
/** The request was sent. */
const requestSent = event("requestSent")();
/** The request could not be sent. */
const requestFailed = event("requestFailed")<{ message: string; detail: string }>();

/** Asks the app to show the album: the joiner is already in, or was just accepted. */
const openAlbum = event("openAlbum")<{ folderId: string }>();
/** Asks the app to take the declined request off this phone. */
export const dismissDeclinedAsk = event("dismissDeclinedAsk")<{ code: string }>();
/** Asks the app to take the request off this phone: a waiting one stops reaching the Admin; a dead one leaves Waiting to join. */
export const cancelAsk = event("cancelAsk")<{ code: string }>();

/** Hands the routing step a choice; the screen is picked there, in the same send. */
function choose(choice: ScreenChoice) {
  return { state: choosingWhichScreenToShow.create(choice), emit: [screenChosen.create()] };
}

/** The screen that says why a link stopped working. */
function stoppedScreen(why: LinkOffWhy | undefined, invite: JoinScreen) {
  switch (why) {
    case "expired":
      return linkExpired.create(invite);
    case "turnedOff":
      return linkTurnedOffByAdmin.create(invite);
    case "ended":
      return linkEndedByAdmin.create(invite);
    case "replaced":
      return linkReplacedByAdmin.create(invite);
    case "albumDeleted":
      return albumDeletedByAdmin.create(invite);
    default:
      return linkStoppedForUnknownReason.create(invite);
  }
}

/** The declined screen for a stored ask: twice once this phone asked again after a No through the same link. */
function declinedScreen(row: AskSummary | undefined, invite: JoinScreen) {
  return row?.declinedEarlier === true
    ? declinedTwiceByAdmin.create(invite)
    : declinedByAdmin.create(invite);
}

function hasEnded(invite: JoinInvite, now: number): boolean {
  return invite.expiresAt !== undefined && now >= invite.expiresAt;
}

type JoinContext = {
  error: string;
  /** The raw message behind `error`, for its Details; "" when the line is not a failure. */
  detail: string;
  /** Asks this phone sent, by invite code, written when the machine hears each went out. */
  asks: Readonly<Record<string, AskSummary>>;
};
type JoinContextHandle = { get(): JoinContext; set(next: JoinContext): void };

export const joinRequestMachine = machine("joinRequest", {
  create: (options: {
    clock: Clock;
    port?: JoinPort;
    known?: Known | ((invite: JoinInvite) => Known);
    /** The ask this phone stored for an invite code, so an answer that arrives after the sheet closed can name the album. */ asked?: (
      code: string,
    ) => AskSummary | undefined;
  }) => {
    const { clock, known = { kind: "new" } } = options;
    const port: JoinPort = options.port ?? {
      ask: async () => [undefined, {}],
      checkLink: async () => [undefined, { turnedOff: false }],
    };
    /** The ask stored for a code: the app passes its own, else the ones this machine sent. */
    function asked(code: string, context: JoinContextHandle): AskSummary | undefined {
      return options.asked === undefined ? context.get().asks[code] : options.asked(code);
    }
    function remember(context: JoinContextHandle, row: AskSummary) {
      context.set({
        ...context.get(),
        asks: { ...context.get().asks, [row.code]: row },
      });
    }
    function forget(context: JoinContextHandle, code: string) {
      const { [code]: _gone, ...asks } = context.get().asks;
      context.set({ ...context.get(), asks });
    }
    function setError(context: JoinContextHandle, error: string) {
      context.set({ ...context.get(), error, detail: "" });
    }
    /** The ask did not go out: the line to show and the raw message behind it. */
    function setSendError(context: JoinContextHandle, failed: { message: string; detail: string }) {
      context.set({ ...context.get(), error: failed.message, detail: failed.detail });
    }
    function isInAlbum(invite: JoinInvite): boolean {
      const { kind } = classify(invite);
      return kind === "own" || kind === "member";
    }
    /** The link's invite with the names this phone heard from the Admin's phone, "" when none. */
    function screenOf(invite: JoinInvite, context: JoinContextHandle): JoinScreen {
      const ask = asked(invite.code, context);
      return { ...invite, album: ask?.albumName ?? "", ownerName: ask?.ownerName ?? "" };
    }
    /** A stored ask as a screen, with the album name its link carried (saved on the ask). */
    function rowInvite(row: AskSummary): JoinScreen {
      return inviteOf(row);
    }
    /** A waiting screen's payload: the stored ask's names once it has any, else the screen's own. */
    function withHeard(invite: JoinScreen, context: JoinContextHandle): JoinScreen {
      const ask = asked(invite.code, context);
      return {
        ...invite,
        album: ask?.albumName || invite.album,
        ownerName: ask?.ownerName || invite.ownerName,
      };
    }
    const classify = typeof known === "function" ? known : () => known;

    /** The screen a usable link opens, from what this phone knows about it. */
    function screenFor(link: JoinInvite, context: JoinContextHandle) {
      const invite = screenOf(link, context);
      const found = classify(invite);
      if (found.kind === "own" || found.kind === "member") {
        return {
          state: alreadyInAlbum.create({ folderId: found.folderId }),
          emit: [openAlbum.create({ folderId: found.folderId })],
        };
      }
      if (found.kind === "waiting") {
        return { state: pendingScreen(requestStep(asked(invite.code, context)), invite) };
      }
      if (found.kind === "stopped") return { state: stoppedScreen(found.why, invite) };
      if (hasEnded(invite, clock.now())) return { state: linkExpired.create(invite) };
      return { state: checkingLink.create(invite) };
    }

    /** The screen a link pasted under the box opens: like `screenFor`, but a stopped link says so under the box and a new one is checked with no sheet. */
    function pastedScreenFor(link: JoinInvite, context: JoinContextHandle) {
      const invite = screenOf(link, context);
      const found = classify(invite);
      if (found.kind === "own" || found.kind === "member") {
        return {
          state: alreadyInAlbum.create({ folderId: found.folderId }),
          emit: [openAlbum.create({ folderId: found.folderId })],
        };
      }
      if (found.kind === "waiting") {
        return { state: pendingScreen(requestStep(asked(invite.code, context)), invite) };
      }
      if (found.kind === "stopped") {
        setError(context, stoppedLine(found.why, invite.ownerName));
        return { state: showingLinkProblem };
      }
      if (hasEnded(invite, clock.now())) {
        setError(context, stoppedLine("expired", invite.ownerName));
        return { state: showingLinkProblem };
      }
      return { state: checkingPastedLink.create(invite) };
    }

    return Actor({
      inputs: [
        welcomeStarted,
        welcomeEnded,
        pasteFoundNothing,
        openLink,
        askWithPastedLink,
        linkEdited,
        joinerMovedOn,
        reopenRequest,
        askToJoin,
        notNow,
        closeWaiting,
        cancelRequest,
        dismissDecline,
        askAgain,
        dismissExpired,
        closeStoppedLink,
        requestAnswered,
        requestChanged,
      ],
      internal: [requestSent, requestFailed, linkChecked, screenChosen, joinedLineRanOut],
      outputs: [openAlbum, dismissDeclinedAsk, cancelAsk],
      states: [
        choosingWhichScreenToShow,
        noInviteOpen,
        showingWelcome,
        holdingInviteUntilWelcomeEnds,
        showingLinkProblem,
        showingHowToCopy,
        joinedAlbum,
        alreadyInAlbum,
        checkingLink,
        checkingPastedLink,
        decidingToAsk,
        sendingRequest,
        sendingRequestAgain,
        waitingForAdminToAccept,
        waitingForYouToUpdate,
        gettingAcceptedAlbum,
        acceptedButCannotOpen,
        declinedByAdmin,
        declinedTwiceByAdmin,
        linkExpired,
        ...stoppedStates,
      ],
      initial: noInviteOpen,
      clock,
      context: { error: "", detail: "", asks: {} } as JoinContext,
      setup: (m) => {
        const openLinkFrom = [showingLinkProblem, showingHowToCopy, joinedAlbum, alreadyInAlbum];
        for (const from of [noInviteOpen, ...openLinkFrom]) {
          m.state(from)
            /** A link opens the screen that fits what this phone knows about it, picked by the routing step. */
            .on(openLink, {
              to: [choosingWhichScreenToShow],
              handler: (e) => {
                const parsed = parseInviteLink(e.payload.text);
                if (parsed.kind !== "invite") {
                  return choose({
                    kind: "linkProblem",
                    error: parsed.kind === "old" ? oldLinkMessage("") : GARBLED_LINK,
                  });
                }
                return choose({ kind: "link", invite: parsed.invite });
              },
            });
        }

        for (const from of [
          checkingLink,
          checkingPastedLink,
          decidingToAsk,
          waitingForAdminToAccept,
          waitingForYouToUpdate,
          gettingAcceptedAlbum,
          acceptedButCannotOpen,
          declinedByAdmin,
          declinedTwiceByAdmin,
          linkExpired,
          ...stoppedStates,
        ]) {
          m.state(from)
            /** A usable link opens its screen; an unusable one shows its error and the current screen stays. */
            .on(openLink, {
              to: [choosingWhichScreenToShow],
              handler: (e, { context }) => {
                const parsed = parseInviteLink(e.payload.text);
                if (parsed.kind !== "invite") {
                  setError(context, parsed.kind === "old" ? oldLinkMessage("") : GARBLED_LINK);
                  return {};
                }
                return choose({ kind: "link", invite: parsed.invite });
              },
            });
        }

        for (const from of [
          noInviteOpen,
          showingLinkProblem,
          showingHowToCopy,
          joinedAlbum,
          alreadyInAlbum,
          checkingLink,
          checkingPastedLink,
          decidingToAsk,
          waitingForAdminToAccept,
          waitingForYouToUpdate,
          gettingAcceptedAlbum,
          acceptedButCannotOpen,
          declinedByAdmin,
          declinedTwiceByAdmin,
          linkExpired,
          ...stoppedStates,
        ]) {
          m.state(from)
            /** A tapped request row shows its current answer. */
            .on(reopenRequest, {
              to: [choosingWhichScreenToShow],
              handler: (e) => choose({ kind: "request", ask: e.payload.ask }),
            });
        }

        for (const from of [
          noInviteOpen,
          showingLinkProblem,
          showingHowToCopy,
          joinedAlbum,
          alreadyInAlbum,
        ]) {
          m.state(from)
            /** "Join" under the paste box, or Paste with an invite link: problems show under the box, a good link opens the question. Dropped while a check runs. */
            .on(askWithPastedLink, {
              to: [showingHowToCopy, choosingWhichScreenToShow],
              handler: (e, { context }) => {
                const text = e.payload.text;
                const parsed = parseInviteLink(text);
                if (parsed.kind !== "invite") {
                  if (text.trim() === "") {
                    setError(context, "");
                    return { state: showingHowToCopy };
                  }
                  return choose({
                    kind: "linkProblem",
                    error: parsed.kind === "old" ? oldLinkMessage("") : GARBLED_LINK,
                  });
                }
                return choose({ kind: "pastedLink", invite: parsed.invite });
              },
            })
            /** An answer that arrives with no sheet open still counts: accepted opens the album, declined says so. */
            .on(requestAnswered, {
              to: [choosingWhichScreenToShow],
              handler: (e, { context }) => {
                const answer = e.payload;
                if (answer.answer === "accepted") {
                  return answer.folderId === undefined
                    ? {}
                    : choose({ kind: "accepted", folderId: answer.folderId });
                }
                const row = asked(answer.code, context);
                if (row === undefined) return {};
                const invite = rowInvite(row);
                return answer.answer === "declined"
                  ? choose({ kind: "declined", invite })
                  : choose({ kind: "linkOff", invite, why: answer.why });
              },
            });
        }
        m.state(joinedAlbum)
          /** The joiner left the album or looked at a photo: the line is done. */
          .on(joinerMovedOn, {
            to: [noInviteOpen],
            handler: () => ({ state: noInviteOpen }),
          })
          /** The line runs out by itself after 10 seconds on the clock. */
          .effect({
            name: "joinedLine",
            sends: [joinedLineRanOut],
            fn: (input) =>
              withTimeout(JOINED_LINE_MS, { input, event: () => joinedLineRanOut.create() }),
          })
          /** The 10 seconds ran out: the line is done. */
          .on(joinedLineRanOut, {
            to: [noInviteOpen],
            handler: () => ({ state: noInviteOpen }),
          });

        for (const from of [showingLinkProblem, showingHowToCopy]) {
          m.state(from)
            /** Typing in the box clears the problem under it. */
            .on(linkEdited, {
              to: [noInviteOpen],
              handler: (_e, { context }) => {
                setError(context, "");
                return { state: noInviteOpen };
              },
            });
        }

        m.state(noInviteOpen)
          /** The first-run welcome opens. */
          .on(welcomeStarted, {
            to: [showingWelcome],
            handler: (_e, { context }) => {
              setError(context, "");
              return { state: showingWelcome };
            },
          });
        m.state(showingWelcome)
          /** A link during the welcome waits; of an unusable one, the line that says so. */
          .on(openLink, {
            to: [holdingInviteUntilWelcomeEnds],
            handler: (e) => {
              const parsed = parseInviteLink(e.payload.text);
              if (parsed.kind === "invite") {
                return { state: holdingInviteUntilWelcomeEnds.create(parsed.invite) };
              }
              const problem = parsed.kind === "old" ? oldLinkMessage("") : GARBLED_LINK;
              return { state: holdingInviteUntilWelcomeEnds.create({ problem }) };
            },
          })
          /** The name is saved with no link waiting: nothing opens. */
          .on(welcomeEnded, {
            to: [noInviteOpen],
            handler: () => ({ state: noInviteOpen }),
          });
        m.state(holdingInviteUntilWelcomeEnds)
          /** A newer link replaces the held one; an unusable one leaves it. */
          .on(openLink, {
            to: [holdingInviteUntilWelcomeEnds],
            handler: (e, { actor }) => {
              const parsed = parseInviteLink(e.payload.text);
              return {
                state: holdingInviteUntilWelcomeEnds.create(
                  parsed.kind === "invite" ? parsed.invite : (actor.snapshot().payload as HeldLink),
                ),
              };
            },
          })
          /** The name is saved: the held link opens the screen that fits it now, or its problem shows under the box. */
          .on(welcomeEnded, {
            to: [choosingWhichScreenToShow],
            handler: (_e, { actor }) => {
              const held = actor.snapshot().payload as HeldLink;
              return "problem" in held
                ? choose({ kind: "linkProblem", error: held.problem })
                : choose({ kind: "link", invite: held });
            },
          });
        for (const from of [noInviteOpen, showingLinkProblem, showingHowToCopy, alreadyInAlbum]) {
          m.state(from)
            /** Paste with nothing copied shows how to copy the link, as help under the box. */
            .on(pasteFoundNothing, {
              to: [showingHowToCopy],
              handler: (_e, { context }) => {
                setError(context, "");
                return { state: showingHowToCopy };
              },
            });
        }

        for (const from of [
          checkingLink,
          checkingPastedLink,
          decidingToAsk,
          sendingRequest,
          sendingRequestAgain,
          linkExpired,
          ...stoppedStates,
        ]) {
          m.state(from)
            /** An accept for an earlier request still opens the album over another sheet. A decline leaves the open sheet alone; the request row shows it. The open declined sheet takes no answer. */
            .on(requestAnswered, {
              to: [choosingWhichScreenToShow],
              handler: (e) => {
                const answer = e.payload;
                return answer.answer === "accepted" && answer.folderId !== undefined
                  ? choose({ kind: "accepted", folderId: answer.folderId })
                  : {};
              },
            });
        }

        const checkFn = ({
          signal,
          emit,
          state: current,
        }: {
          signal: AbortSignal;
          emit: (e: ReturnType<typeof linkChecked.create>) => void;
          state: { payload: unknown };
        }) =>
          runInvoke(
            signal,
            () =>
              port.checkLink?.(current.payload as JoinInvite) ??
              Promise.resolve([undefined, { turnedOff: false }] as [unknown, unknown]),
            (r) =>
              emit(
                linkChecked.create({
                  turnedOff: (r as { turnedOff?: unknown } | undefined)?.turnedOff === true,
                }),
              ),
            () => emit(linkChecked.create({ turnedOff: false })),
          );
        m.state(checkingLink)
          /** The owner's phone is asked whether the link is off. Nothing is sent, and no failure is shown: not knowing leads to the question. */
          .effect({
            name: "checkLink",
            sends: [linkChecked],
            fn: checkFn,
          })
          /** Off: the link is refused before any question. Anything else: today's question. */
          .on(linkChecked, {
            to: [linkTurnedOffByAdmin, decidingToAsk],
            handler: (e, { actor, context }) => {
              const invite = actor.snapshot().payload as JoinScreen;
              if (e.payload.turnedOff) return { state: linkTurnedOffByAdmin.create(invite) };
              // An unreadable link opened during the check set an error the check screen never shows.
              setError(context, "");
              return { state: decidingToAsk.create(invite) };
            },
          });
        m.state(checkingPastedLink)
          /** The same check for a pasted link; the answer is handled under the box. */
          .effect({
            name: "checkPastedLink",
            sends: [linkChecked],
            fn: checkFn,
          })
          /** Off or ended: the link is refused under the box. Anything else: the question, where the person chooses what this phone keeps. */
          .on(linkChecked, {
            to: [choosingWhichScreenToShow, decidingToAsk],
            handler: (e, { actor }) => {
              const invite = actor.snapshot().payload as JoinScreen;
              const why = e.payload.turnedOff
                ? "turnedOff"
                : hasEnded(invite, clock.now())
                  ? "expired"
                  : undefined;
              if (why !== undefined) {
                return choose({ kind: "linkProblem", error: stoppedLine(why, invite.ownerName) });
              }
              return { state: decidingToAsk.create(invite) };
            },
          });
        m.state(decidingToAsk)
          /** "Join": the request goes out and the buttons lock. */
          .on(askToJoin, {
            to: [sendingRequest, linkExpired],
            handler: (e, { actor, context }) => {
              setError(context, "");
              const invite = actor.snapshot().payload as JoinScreen;
              // The link may have ended while the question was open.
              if (hasEnded(invite, clock.now())) return { state: linkExpired.create(invite) };
              return { state: sendingRequest.create({ ...invite, keepAll: e.payload.keepAll }) };
            },
          })
          /** "Not now": nothing was sent. */
          .on(notNow, {
            to: [noInviteOpen],
            handler: () => ({ state: noInviteOpen }),
          });

        const sendFn = ({
          signal,
          emit,
          state: current,
        }: {
          signal: AbortSignal;
          emit: (
            e: ReturnType<typeof requestSent.create> | ReturnType<typeof requestFailed.create>,
          ) => void;
          state: { payload: unknown };
        }) =>
          runInvoke(
            signal,
            () => port.ask(current.payload as JoinInvite),
            () => emit(requestSent.create()),
            (detail) => {
              // Refused because this phone is in the album: nothing has to be sent.
              if (isInAlbum(current.payload as JoinInvite)) emit(requestSent.create());
              else emit(requestFailed.create({ message: SEND_FAILED, detail }));
            },
          );
        m.state(sendingRequest)
          /** The request is handed to the phone's sharing layer. */
          .effect({
            name: "sendRequest",
            sends: [requestSent, requestFailed],
            fn: sendFn,
          })
          /** The request is on its way: "Waiting for <Admin>". When this phone turns out to be in the album, the album opens. */
          .on(requestSent, {
            to: [choosingWhichScreenToShow],
            handler: (_e, { actor, context }) => {
              const invite = actor.snapshot().payload as JoinScreen;
              if (isInAlbum(invite)) return choose({ kind: "link", invite });
              remember(context, askOf(invite, clock.now()));
              return choose({
                kind: "pending",
                step: requestStep(asked(invite.code, context)),
                invite: withHeard(invite, context),
              });
            },
          })
          /** The send failed: back to the question, with the error shown. */
          .on(requestFailed, {
            to: [decidingToAsk],
            handler: (e, { actor, context }) => {
              setSendError(context, e.payload);
              return { state: decidingToAsk.create(actor.snapshot().payload as JoinScreen) };
            },
          });
        m.state(sendingRequestAgain)
          /** The declined request is handed to the phone's sharing layer again; it replaces the declined one. */
          .effect({
            name: "sendRequestAgain",
            sends: [requestSent, requestFailed],
            fn: sendFn,
          })
          /** The declined request is on its way again, or the album opens as above. */
          .on(requestSent, {
            to: [choosingWhichScreenToShow],
            handler: (_e, { actor, context }) => {
              const invite = actor.snapshot().payload as JoinScreen;
              if (isInAlbum(invite)) return choose({ kind: "link", invite });
              remember(context, {
                ...askOf(invite, clock.now()),
                albumName: invite.album,
                ownerName: invite.ownerName,
                declinedEarlier: true,
              });
              return choose({
                kind: "pending",
                step: requestStep(asked(invite.code, context)),
                invite: withHeard(invite, context),
              });
            },
          })
          /** The send failed: back to the declined screen, with the error shown. */
          .on(requestFailed, {
            to: [declinedByAdmin],
            handler: (e, { actor, context }) => {
              setSendError(context, e.payload);
              return { state: declinedByAdmin.create(actor.snapshot().payload as JoinScreen) };
            },
          });

        for (const from of pendingStates) {
          m.state(from)
            /** The joiner closes the screen; the request stays pending. */
            .on(closeWaiting, {
              to: [noInviteOpen],
              handler: () => ({ state: noInviteOpen }),
            })
            /** The joiner takes the request back; the app removes it from this phone. */
            .on(cancelRequest, {
              to: [noInviteOpen],
              handler: (_e, { actor, context }) => {
                const invite = actor.snapshot().payload as JoinScreen;
                forget(context, invite.code);
                return { state: noInviteOpen, emit: [cancelAsk.create({ code: invite.code })] };
              },
            })
            /** The Admin answered. Only an answer for this request counts. */
            .on(requestAnswered, {
              to: [choosingWhichScreenToShow],
              handler: (e, { actor }) => {
                const invite = actor.snapshot().payload as JoinScreen;
                const answer = e.payload;
                if (answer.code !== invite.code) return {};
                if (answer.answer === "accepted") {
                  return answer.folderId === undefined
                    ? {}
                    : choose({ kind: "accepted", folderId: answer.folderId });
                }
                return answer.answer === "declined"
                  ? choose({ kind: "declined", invite })
                  : choose({ kind: "linkOff", invite, why: answer.why });
              },
            })
            /** This request changed: the screen follows its step and shows the names. Another request's change does nothing. */
            .on(requestChanged, {
              to: [choosingWhichScreenToShow],
              handler: (e, { actor }) => {
                const invite = actor.snapshot().payload as JoinScreen;
                const { code, step, names } = e.payload;
                return code === invite.code
                  ? choose({ kind: "pending", step, invite: { ...invite, ...names } })
                  : {};
              },
            });
        }

        /** The joiner closes a stopped-link or expired screen; a dead request leaves Waiting to join. */
        for (const [from, close] of [
          ...stoppedStates.map((st) => [st, closeStoppedLink] as const),
          [linkExpired, dismissExpired] as const,
        ]) {
          m.state(from).on(close, {
            to: [noInviteOpen],
            handler: (_e, { actor, context }) => {
              const { code } = actor.snapshot().payload as JoinScreen;
              const row = asked(code, context);
              if (row === undefined || row.status === "declined") return { state: noInviteOpen };
              forget(context, code);
              return { state: noInviteOpen, emit: [cancelAsk.create({ code })] };
            },
          });
        }

        m.state(declinedByAdmin)
          /** "Try again": the same request goes out again. */
          .on(askAgain, {
            to: [sendingRequestAgain],
            handler: (_e, { actor, context }) => {
              setError(context, "");

              return { state: sendingRequestAgain.create(actor.snapshot().payload as JoinScreen) };
            },
          })
          /** "Not now": the request comes off this phone. */
          .on(dismissDecline, {
            to: [noInviteOpen],
            handler: (_e, { actor, context }) => {
              setError(context, "");

              return {
                state: noInviteOpen,
                emit: [
                  dismissDeclinedAsk.create({
                    code: (actor.snapshot().payload as JoinScreen).code,
                  }),
                ],
              };
            },
          });

        m.state(declinedTwiceByAdmin)
          /** "Close": the request comes off this phone. */
          .on(dismissDecline, {
            to: [noInviteOpen],
            handler: (_e, { actor, context }) => {
              setError(context, "");

              return {
                state: noInviteOpen,
                emit: [
                  dismissDeclinedAsk.create({
                    code: (actor.snapshot().payload as JoinScreen).code,
                  }),
                ],
              };
            },
          });

        /** The one routing step: the screen a choice names, picked from its payload. Never on screen. */
        m.state(choosingWhichScreenToShow).on(screenChosen, {
          to: [
            showingLinkProblem,
            alreadyInAlbum,
            joinedAlbum,
            checkingLink,
            checkingPastedLink,
            waitingForAdminToAccept,
            waitingForYouToUpdate,
            gettingAcceptedAlbum,
            acceptedButCannotOpen,
            declinedByAdmin,
            declinedTwiceByAdmin,
            linkExpired,
            ...stoppedStates,
          ],
          handler: (_e, { actor, context }) => {
            const choice = actor.snapshot().payload as ScreenChoice;
            switch (choice.kind) {
              case "link":
                setError(context, "");
                return screenFor(choice.invite, context);
              case "pastedLink":
                setError(context, "");
                return pastedScreenFor(choice.invite, context);
              case "linkProblem":
                setError(context, choice.error);
                return { state: showingLinkProblem };
              case "request": {
                const invite = rowInvite(choice.ask);
                if (choice.ask.status === "linkOff") {
                  return { state: stoppedScreen(choice.ask.why, invite) };
                }
                return choice.ask.status === "declined"
                  ? { state: declinedScreen(choice.ask, invite) }
                  : { state: pendingScreen(requestStep(choice.ask), invite) };
              }
              case "pending":
                // LIMITATION(#810): mantaq#721 sends no change when only the payload differs; setting the context does.
                setError(context, "");
                return { state: pendingScreen(choice.step, choice.invite) };
              case "accepted":
                return {
                  state: joinedAlbum.create({ folderId: choice.folderId }),
                  emit: [openAlbum.create({ folderId: choice.folderId })],
                };
              case "declined":
                return { state: declinedScreen(asked(choice.invite.code, context), choice.invite) };
              case "linkOff":
                return { state: stoppedScreen(choice.why, choice.invite) };
            }
          },
        });
      },
    });
  },
});

/** The stored ask keeps the link end, so a later Try again from the declined screen sends it too. */
function askOf(invite: JoinInvite, askedAt: number): AskSummary {
  return {
    code: invite.code,
    owner: invite.owner,
    albumName: "",
    ownerName: "",
    askedAt,
    status: "waiting",
    ...(invite.expiresAt === undefined ? {} : { linkEnd: invite.expiresAt }),
    ...(invite.linkAlbum === undefined ? {} : { linkAlbum: invite.linkAlbum }),
  };
}

function inviteOf(row: AskSummary): JoinScreen {
  return {
    code: row.code,
    owner: row.owner,
    album: row.albumName,
    ownerName: row.ownerName,
    ...(row.linkEnd === undefined ? {} : { expiresAt: row.linkEnd }),
    ...(row.linkAlbum === undefined ? {} : { linkAlbum: row.linkAlbum }),
  };
}
