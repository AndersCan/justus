import type { Snapshot } from "@mantaq/core";
import { onOutput } from "@mantaq/sugar";
import { gateway } from "../../gateway";
import { currentPage, onPageChange, open } from "../router-machine";
import { classifyInvite } from "../../utils/classify-invite";
import type { AskSummary, KeepAllChoice } from "@justus/core";
import { folders, foldersActor } from "../folders-machine";
import { lightboxActor } from "../lightbox-machine";
import {
  requestAnswered,
  requestStep,
  requestChanged,
  welcomeStarted,
  welcomeEnded,
  pasteFoundNothing,
  askAgain,
  askToJoin,
  askWithPastedLink,
  joinerMovedOn,
  linkEdited,
  cancelRequest,
  closeStoppedLink,
  closeWaiting,
  joinRequestMachine,
  type JoinScreen,
  dismissDecline,
  dismissExpired,
  type HeldLink,
  notNow,
  openLink,
  reopenRequest,
  type RequestAnswer,
  type RequestStep,
} from "./join-request-machine";

export const JOIN_STATES = [
  "noInviteOpen",
  "showingLinkProblem",
  "showingHowToCopy",
  "joinedAlbum",
  "alreadyInAlbum",
  "checkingLink",
  "checkingPastedLink",
  "decidingToAsk",
  "showingWelcome",
  "holdingInviteUntilWelcomeEnds",
  "sendingRequest",
  "sendingRequestAgain",
  "waitingForAdminToAccept",
  "waitingForYouToUpdate",
  "gettingAcceptedAlbum",
  "acceptedButCannotOpen",
  "declinedByAdmin",
  "declinedTwiceByAdmin",
  "linkExpired",
  "linkTurnedOffByAdmin",
  "linkEndedByAdmin",
  "linkReplacedByAdmin",
  "albumDeletedByAdmin",
  "linkStoppedForUnknownReason",
] as const;

/** What the person chose in the join sheet to download of the album. */
export interface AskChoice {
  keepAll: KeepAllChoice;
}

/** What the join screens draw: which screen, whose album, and any error. */
export type JoinView = {
  state: (typeof JOIN_STATES)[number];
  invite: JoinScreen | null;
  error: string;
  /** The raw message behind `error`, when something failed. */
  detail?: string;
};

/** What the join screens draw, as a pure function of the actor snapshot. */
export function joinViewOf(snapshot: Snapshot<unknown>): JoinView {
  const name = snapshot.path[0] as JoinView["state"];
  const isHeldProblem =
    name === "holdingInviteUntilWelcomeEnds" && "problem" in (snapshot.payload as HeldLink);
  return {
    state: name,
    invite:
      name === "noInviteOpen" ||
      name === "showingWelcome" ||
      name === "showingLinkProblem" ||
      name === "showingHowToCopy" ||
      name === "joinedAlbum" ||
      name === "alreadyInAlbum" ||
      isHeldProblem
        ? null
        : (snapshot.payload as JoinScreen),
    error: (snapshot.context as { error: string }).error,
    detail: (snapshot.context as { detail: string }).detail || undefined,
  };
}

/** The album this phone was just let into, while the join screen is in that state. */
export function joinedNow(snapshot: Snapshot<unknown>): { folderId: string } | undefined {
  return snapshot.path[0] === "joinedAlbum"
    ? (snapshot.payload as { folderId: string })
    : undefined;
}

/** The backend refuses an ask for an album this phone has. */
const ALREADY_IN_ALBUM = "justus.photos/already-enrolled";

function isListingAlbums(): boolean {
  const [name] = foldersActor.snapshot().path;
  return name === "albumsNotLoaded" || name === "loadingAlbums";
}

/** Runs `next` once the album list was read, or could not be. */
function onceAlbumsListed(next: () => void): void {
  if (!isListingAlbums()) {
    next();
    return;
  }
  const stop = foldersActor.on("change", {
    fn: () => {
      if (isListingAlbums()) return;
      stop();
      next();
    },
  });
}

export const joinActor = joinRequestMachine.create({
  known: (invite) => {
    const { folders: albums, archived, asks } = foldersActor.snapshot().context;
    return classifyInvite(invite.code, [...albums, ...archived], asks, invite.expiresAt);
  },
  asked: (code) => foldersActor.snapshot().context.asks.find((a) => a.code === code),
  port: {
    ask: async (invite) => {
      const outcome = await gateway.ask(invite.code, {
        owner: invite.owner,
        link: {
          linkEnd: invite.expiresAt,
          linkProtocol: invite.protocol,
          linkAlbum: invite.linkAlbum,
        },
        ...(invite.keepAll === undefined ? {} : { keepAll: invite.keepAll }),
      });
      const [refused] = outcome;
      const isIn = refused?.code === ALREADY_IN_ALBUM;
      if (!refused || isIn) folders.refresh();
      // The screen that comes next is picked from the list, which did not have the album yet.
      if (isIn) await new Promise<void>(onceAlbumsListed);
      return outcome;
    },
    checkLink: (invite) => gateway.linkTurnedOff(invite.code, invite.owner),
  },
});

onOutput(joinActor, (e) => {
  if (e.type === "openAlbum") {
    open(`/albums/${(e.payload as { folderId: string }).folderId}`, {
      replace: currentPage()?.route === "welcome",
    });
  }
  if (e.type === "dismissDeclinedAsk") {
    void gateway
      .dismissDeclinedAsk((e.payload as { code: string }).code)
      .then(() => folders.refresh());
  }
  if (e.type === "cancelAsk") {
    void gateway.cancelAsk((e.payload as { code: string }).code).then(() => folders.refresh());
  }
});

onPageChange((_page, old) => {
  const now = joinedNow(joinActor.snapshot());
  if (now !== undefined && old?.route === "photoAlbum" && old.params.id === now.folderId) {
    joinActor.send(joinerMovedOn.create());
  }
});

/** Opening a photo on the album the accept opened is the first look: the line goes. */
lightboxActor.on("change", {
  fn: (s, prev) => {
    if (prev.context.photo !== undefined || s.context.photo === undefined) return;
    const now = joinedNow(joinActor.snapshot());
    const page = currentPage();
    if (now !== undefined && page?.route === "photoAlbum" && page.params.id === now.folderId) {
      joinActor.send(joinerMovedOn.create());
    }
  },
});

/** The step each pending screen shows. */
const STEP_ON_SCREEN: Readonly<Record<string, RequestStep | undefined>> = {
  waitingForAdminToAccept: "adminToAccept",
  waitingForYouToUpdate: "youToUpdate",
  gettingAcceptedAlbum: "gettingAlbum",
  acceptedButCannotOpen: "cannotOpen",
};

interface AsksSource {
  snapshot(): {
    context: {
      asks: readonly {
        code: string;
        albumName: string;
        ownerName: string;
        whoMustUpdate?: "you";
        accepted?: "gettingAlbum" | "cannotOpen";
      }[];
    };
  };
  on(event: "change", options: { fn: () => void }): () => void;
}

interface JoinTarget {
  snapshot(): Snapshot<unknown>;
  send(e: ReturnType<typeof requestChanged.create>): unknown;
}

/**
 * Tells the join screen when the open request moves on: an update is needed, the Admin accepted, or the album cannot be opened.
 * Sends only when the screen would change.
 */
export function wireAsksToJoin(foldersSource: AsksSource, target: JoinTarget): () => void {
  return foldersSource.on("change", {
    fn: () => {
      const snap = target.snapshot();
      const name = snap.path[0];
      const shownStep = STEP_ON_SCREEN[name];
      if (shownStep === undefined) return;
      const shown = snap.payload as JoinScreen;
      const { code } = shown;
      const ask = foldersSource.snapshot().context.asks.find((a) => a.code === code);
      const step = requestStep(ask);
      const names =
        ask === undefined || ask.albumName === ""
          ? undefined
          : { album: ask.albumName, ownerName: ask.ownerName };
      const named =
        names !== undefined && (names.album !== shown.album || names.ownerName !== shown.ownerName);
      if (step === shownStep && !named) return;
      target.send(requestChanged.create({ code, step, ...(names === undefined ? {} : { names }) }));
    },
  });
}

wireAsksToJoin(foldersActor, joinActor);

export const join = {
  /** The first-run welcome opened. */
  welcomeStarted: () => joinActor.send(welcomeStarted.create()),
  /** The name is saved; a held link now asks. */
  welcomeEnded: () => joinActor.send(welcomeEnded.create()),
  /** Paste found nothing copied. */
  pasteFoundNothing: () => joinActor.send(pasteFoundNothing.create()),
  /** Pasted text, a scanned code or a link the host opened. */
  openLink: (text: string) => joinActor.send(openLink.create({ text })),
  /** A link from outside the app. It can come before the first album list, which says whether this phone is in the album. */
  openLinkOnceListed: (text: string) => {
    const isWelcome = ["showingWelcome", "holdingInviteUntilWelcomeEnds"].includes(
      joinViewOf(joinActor.snapshot()).state,
    );
    // The welcome holds the link itself, and names who invited.
    if (isWelcome) join.openLink(text);
    else onceAlbumsListed(() => join.openLink(text));
  },
  /** A tapped request row in the albums list. */
  reopenRequest: (row: AskSummary) => joinActor.send(reopenRequest.create({ ask: row })),
  /** "Join" under the paste box. */
  askWithPastedLink: (text: string) => joinActor.send(askWithPastedLink.create({ text })),
  /** The text in the paste box changed. */
  linkEdited: () => joinActor.send(linkEdited.create()),
  askToJoin: (choice: AskChoice) => joinActor.send(askToJoin.create(choice)),
  notNow: () => joinActor.send(notNow.create()),
  cancelRequest: () => joinActor.send(cancelRequest.create()),
  closeWaiting: () => joinActor.send(closeWaiting.create()),
  dismissDecline: () => joinActor.send(dismissDecline.create()),
  askAgain: () => joinActor.send(askAgain.create()),
  dismissExpired: () => joinActor.send(dismissExpired.create()),
  closeStoppedLink: () => joinActor.send(closeStoppedLink.create()),
  /** The Admin's answer reached this phone. */
  requestAnswered: (answer: RequestAnswer) => joinActor.send(requestAnswered.create(answer)),
};
