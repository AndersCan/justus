/**
 * Taking one person out of an album on the Admin's phone: off the lists, noted
 * as removed and former. The album keeps its drives and its invite link.
 * Whether they may be removed is decided by `remove-member.ts`. Ports only (ADR 0002).
 */
import { type EitherResult, PhotoError } from "../photo-error.ts";
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import { addRemovedPerson, checkRemovedPeople } from "../albums/removed-people.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { MemberChange } from "./answer-request.ts";
import type { P2pLog } from "../p2p-log.ts";
import { removeAlbumMember } from "../albums/albums.ts";
import { removeViewer } from "../membership/viewers.ts";
import type { ViewersFile } from "../membership/records.ts";

/** What the album knew about a person as they leave: their name and the photos they hold. */
export type Leaving = { name: string; ids: ReadonlySet<string> };

export interface NoteRemovalOptions {
  /** Their name on the list that held them. */
  name: string;
  /** When they were removed, in ms since epoch. */
  at: number;
}

export interface NoteFormerOptions {
  /** Their identity; undefined when unknown. */
  identity: string | undefined;
}

/** What removing one person needs from the album; photo-store fills it per album. */
export interface RemovePorts {
  /** The album's own drive: both lists and the removed note are on it. */
  folderDrive: Drive;
  log: P2pLog;
  /** Keeps the Viewers list just written, so the next read sees it. */
  keepViewers(viewers: ViewersFile["viewers"]): void;
  /** Marks the Remove of `key` as unfinished, saved before anything is written, so a failed one is finished later. */
  markMoveOwed(key: string): void;
  /** Takes back {@link markMoveOwed}. */
  clearMoveOwed(key: string): void;
  /** Clears the person's accepted answer, so it is not served to them after they are taken off. */
  clearAnswer(identity: string | undefined): void;
  /** Their name and held photos, read before they leave; undefined when they hold none. */
  leaving(key: string): Promise<Leaving | undefined>;
  /** The identity behind drive key `key`, from who is connected or their drive; undefined when unknown. */
  identityOf(key: string): Promise<string | undefined>;
  /** Saves on the album's record that `identity` was removed. */
  noteRemoval(identity: string, options: NoteRemovalOptions): void;
  /** The same for a person this phone does not know the identity of: kept by drive key until it is learned. */
  noteUnknownRemoval(key: string, options: NoteRemovalOptions): void;
  /** Adds the leaver to the album's former list; undefined `leaving` does nothing. */
  noteFormer(leaving: Leaving | undefined, options: NoteFormerOptions): Promise<void>;
  /** For the rest of this session a request from `key` is not listed. */
  denyForSession(key: string): void;
  /** Ends the Remove once the lists and the note are written: takes the person's earlier drives out of the album and clears the owed mark. Resolves to why it failed, or undefined. */
  finishRemove(key: string, options: { identity: string | undefined }): Promise<string | undefined>;
  /** Reads the lists again and re-arms the watchers on the members' drives. */
  refreshMembers(): Promise<void>;
  changed(change: MemberChange): void;
}

export interface TakeOffOptions {
  /** Lowercase hex drive key of the person. */
  memberKey: string;
  /** Listed in the Collaborators list. */
  isMember: boolean;
  /** Listed in the Viewers list (`viewers`). */
  isViewer: boolean;
  /** An earlier Remove of them was not finished. */
  owed: boolean;
  /** Their name on whichever list holds them; undefined when neither does. */
  removedName: string | undefined;
  /** The Viewers list as just read. */
  viewers: ViewersFile["viewers"];
}

/** Throws a Collaborator write failure; the album's registry write is not recoverable here. */
function unsafeThrowWriteFailure(message: string): never {
  throw new Error(message);
}

/**
 * Takes one person off the album's lists and notes them as removed and former;
 * nothing is copied or moved. The first failing step returns its error; a
 * failed list write clears the owed mark, while a failed removed note leaves
 * it, so the rest is done later. A removed note that cannot be read stops the
 * Remove before anything is written. A Collaborator missing from the registry
 * is NOT_FOUND; a Collaborator write that fails throws.
 */
export async function takeOffLists(
  ports: RemovePorts,
  options: TakeOffOptions,
): Promise<EitherResult<{ ok: boolean }>> {
  const { memberKey, isMember, isViewer, owed, removedName, viewers } = options;
  // Before anything is written: a person half removed is worse than one not removed.
  const [unreadable] = await checkRemovedPeople(ports.folderDrive, { log: ports.log });
  if (unreadable) return err(ErrorCode.HOST_ERROR, `Cannot remove: ${unreadable.reason}`);
  // Asked while they are still in the album: afterwards their drive may be closed.
  const identity = await ports.identityOf(memberKey);
  const listed = isMember || isViewer;
  if (listed) ports.markMoveOwed(memberKey);
  const leaving = await ports.leaving(memberKey);
  // Once a list is written the person is half off: the rest stays owed.
  let wroteList = false;
  if (isMember) {
    const [memberError] = await removeAlbumMember(ports.folderDrive, {
      memberKey,
      log: ports.log,
    });
    if (memberError) {
      ports.clearMoveOwed(memberKey);
      if (memberError.kind === "no-such-member") return err(PhotoError.NOT_FOUND, "No such member");
      unsafeThrowWriteFailure(memberError.message);
    }
    wroteList = true;
  }
  if (isViewer) {
    const [viewerError, written] = await removeViewer(ports.folderDrive, {
      viewers: { version: 1, viewers },
      viewerKey: memberKey,
    });
    if (viewerError) {
      if (!wroteList) ports.clearMoveOwed(memberKey);
      return err(ErrorCode.HOST_ERROR, `Cannot remove: ${viewerError.message}`);
    }
    ports.keepViewers(written.viewers);
  }
  const needsNote = listed || owed;
  if (needsNote) {
    const [noteError] = await addRemovedPerson(ports.folderDrive, {
      key: memberKey,
      ...(identity === undefined ? {} : { identity }),
      log: ports.log,
    });
    if (noteError) return err(ErrorCode.HOST_ERROR, `Cannot remove: ${noteError.reason}`);
    ports.clearAnswer(identity);
    if (removedName !== undefined) {
      const removal = { name: removedName, at: Date.now() };
      if (identity === undefined) ports.noteUnknownRemoval(memberKey, removal);
      else ports.noteRemoval(identity, removal);
    }
    await ports.noteFormer(leaving, { identity });
  } else {
    // On no list, still on their way to the new drives: an open invitation would let them back in.
    ports.clearAnswer(identity);
  }
  ports.denyForSession(memberKey);
  const unfinished = await ports.finishRemove(memberKey, { identity });
  if (unfinished) return err(ErrorCode.HOST_ERROR, `Cannot remove: ${unfinished}`);
  await ports.refreshMembers();
  ports.changed({ cause: "enroll", memberKey });
  return ok({ ok: true });
}
