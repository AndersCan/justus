import type { WireMessage } from "@ekrooh/bare/core";
import { type LinkOffWhy, type OriginalChange, photoSpecs } from "@justus/core";
import { guardClearing, guardPush, guardProgress, guardSpeed } from "./contract-guard";
import { flags } from "./machines/flags-machine";
import { folders, foldersActor } from "./machines/folders-machine";
import { photoList } from "./machines/paced-reload";
import { friends } from "./machines/friends-machine";
import { gallery } from "./machines/gallery-machine";
import { requests } from "./machines/requests-machine";
import { friendOffer } from "./machines/sharing/friend-offer";
import { pictures } from "./machines/pictures-machine";
import { join } from "./machines/sharing/join-request";
import { readFriendLinks } from "./machines/friend-link/friend-links";
import {
  albumComes,
  albumsChanged,
  fileComes,
  isPersonsComputer,
  readOwnComputers,
} from "./machines/own-computer/own-computers";
import { readNewPhone } from "./machines/own-computer/new-phones";
import type { RequestAnswer } from "./machines/sharing/join-request-machine";
import { sync, syncActor } from "./machines/sync-machine";
import { downloadProgress } from "./machines/download-progress-machine";
import { downloadSpeed } from "./machines/download-speed-machine";
import { storage } from "./machines/storage/storage";
import { originalTold } from "./views/full-photo";
import { droppedToast, type DroppedIn } from "./views/dropped-toast";
import { deletedNote, type DeletedIn } from "./views/deleted-note";
import { roleToast, type RoleChangeIn } from "./views/role-toast";

/** The `cause` carried in a `photos.changed` dispatch, if any. */
export function changeCause(header: unknown): string | undefined {
  const args = (header as { args?: { cause?: unknown } }).args;
  return typeof args?.cause === "string" ? args.cause : undefined;
}

const linkOffWhys: readonly unknown[] = [
  "expired",
  "turnedOff",
  "replaced",
  "albumDeleted",
  "ended",
];

/** The Admin's answer carried by a `photos.changed` push with cause "ask". */
export function askAnswer(args: unknown): RequestAnswer | undefined {
  const a = (args ?? {}) as {
    cause?: unknown;
    code?: unknown;
    answer?: unknown;
    folderId?: unknown;
    why?: unknown;
  };
  if (a.cause !== "ask" || typeof a.code !== "string") return undefined;
  if (a.answer === "declined") return { code: a.code, answer: "declined" };
  if (a.answer === "linkOff") {
    const why = linkOffWhys.includes(a.why) ? (a.why as LinkOffWhy) : undefined;
    return { code: a.code, answer: "linkOff", why };
  }
  if (a.answer !== "accepted") return undefined;
  return {
    code: a.code,
    answer: "accepted",
    folderId: typeof a.folderId === "string" ? a.folderId : undefined,
  };
}

/** The role change carried by a `photos.changed` push with cause "role". */
export function roleChangeOf(args: unknown): RoleChangeIn | undefined {
  const a = (args ?? {}) as { cause?: unknown; folderId?: unknown; role?: unknown };
  if (a.cause !== "role" || typeof a.folderId !== "string") return undefined;
  if (typeof a.role !== "object" || a.role === null) return undefined;
  return { ...(a.role as Omit<RoleChangeIn, "folderId">), folderId: a.folderId };
}

/** The deleted photos carried by a `photos.changed` push with cause "deleted". */
export function deletedOf(args: unknown): DeletedIn | undefined {
  const a = (args ?? {}) as { cause?: unknown; folderId?: unknown; deleted?: unknown };
  if (a.cause !== "deleted" || typeof a.folderId !== "string") return undefined;
  if (typeof a.deleted !== "object" || a.deleted === null) return undefined;
  return { ...(a.deleted as Omit<DeletedIn, "folderId">), folderId: a.folderId };
}

/** The phones that dropped a photo, carried by a `photos.changed` push with cause "dropped". */
export function droppedOf(args: unknown): DroppedIn | undefined {
  const a = (args ?? {}) as { cause?: unknown; folderId?: unknown; dropped?: unknown };
  if (a.cause !== "dropped" || typeof a.folderId !== "string") return undefined;
  if (typeof a.dropped !== "object" || a.dropped === null) return undefined;
  // guardPush has checked the shape of people.
  return { folderId: a.folderId, people: (a.dropped as Pick<DroppedIn, "people">).people };
}

/** Routes inbound wire messages: backend→web pushes refresh the actors;
 * invoke failures log. */
export function handleMessage(msg: WireMessage) {
  const h = msg.header;
  const speed = photoSpecs.speed;
  const isSpeedPush =
    h.type === "DISPATCH" && h.pluginId === speed.pluginId && h.event === speed.name;
  if (isSpeedPush) {
    if (!guardSpeed(h.args)) return;
    albumComes(h.args);
    // Only the album the sync shows: a speed for another album is not on screen.
    if (h.args.folderId !== syncActor.snapshot().context.status?.folder.id) return;
    downloadSpeed.seen(h.args);
    return;
  }
  const { progress, clearing } = photoSpecs;
  const isProgressPush =
    h.type === "DISPATCH" && h.pluginId === progress.pluginId && h.event === progress.name;
  if (isProgressPush) {
    if (!guardProgress(h.args)) return;
    fileComes(h.args);
    // As with the speed: several albums can come at once, and one is on screen.
    if (h.args.folderId !== syncActor.snapshot().context.status?.folder.id) return;
    downloadProgress.seen(h.args);
    return;
  }
  const isClearingPush =
    h.type === "DISPATCH" && h.pluginId === clearing.pluginId && h.event === clearing.name;
  if (isClearingPush) {
    if (guardClearing(h.args)) storage.progressed(h.args);
    return;
  }
  const changed = photoSpecs.changed;
  if (h.type === "DISPATCH" && h.pluginId === changed.pluginId && h.event === changed.name) {
    // A malformed push is reported by field, not acted on.
    if (!guardPush(h.args)) return;
    // A presence change only moves the member list; skip the heavy reloads.
    if (changeCause(h) === "presence") {
      sync.refresh();
      // Each album says whether the home computer is reachable.
      const { folders: shown, archived } = foldersActor.snapshot().context;
      if ([...shown, ...archived].some(({ helper }) => helper)) folders.refresh();
      return;
    }
    // Only a profile picture changed.
    if (changeCause(h) === "pictures") {
      void pictures.load();
      return;
    }
    // A friend link was accepted or answered: only the friends changed.
    if (changeCause(h) === "friend") {
      void readFriendLinks();
      void friends.readMet();
      return;
    }
    // The person's own computers changed, or how far one is.
    if (changeCause(h) === "computers") {
      void readOwnComputers();
      void readNewPhone();
      // A new phone's yes (or no) can lift the hold on leaving an album: the albums say so.
      folders.refresh();
      return;
    }
    // One original can be loaded now, or is stuck for another reason: the open photo's line, then the list.
    if (changeCause(h) === "original") {
      // guardPush has checked the shape.
      const { original, folderId } = h.args as { original?: OriginalChange; folderId?: string };
      if (original) originalTold(original, folderId);
      photoList.changed();
      return;
    }
    // Who holds a photo changed: the open photo's line and the album page's still-to-drop line need it.
    // A report was added or dismissed: the Admin's Reports list reads again, and the rest of the push refreshes as usual.
    if (changeCause(h) === "flags") {
      flags.refresh();
    }
    if (changeCause(h) === "holders") {
      photoList.changed();
      sync.refresh();
      return;
    }
    // A delete found by a list that is already current: tell the person, reload nothing.
    const deleted = deletedOf(h.args);
    if (deleted) {
      if (!isPersonsComputer()) deletedNote.add(deleted);
      return;
    }
    // A friend's phone let go of a deleted photo: tell the person, and re-read who still has one.
    const dropped = droppedOf(h.args);
    if (dropped) {
      if (!isPersonsComputer()) droppedToast.show(dropped);
      sync.refresh();
      return;
    }
    gallery.synced(Date.now());
    photoList.changed();
    sync.refresh();
    folders.refresh();
    requests.refresh();
    albumsChanged();
    void pictures.load();
    const roleChange = roleChangeOf(h.args);
    if (roleChange) roleToast.changed(roleChange);
    const answer = askAnswer(h.args);
    if (answer) {
      join.requestAnswered(answer);
      if (answer.answer === "accepted") {
        friendOffer.askAnswered(answer.code, answer.answer, answer.folderId);
      } else if (answer.answer === "declined") {
        friendOffer.askAnswered(answer.code, answer.answer);
      }
    }
  } else if (h.type === "INVOKE_RESPONSE" && h.error) {
    console.error("Plugin invoke failed:", h.pluginId, h.event, h.error.message);
  }
}
