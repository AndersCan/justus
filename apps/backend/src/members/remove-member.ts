/**
 * The Admin removes one person from an album: who may, then the writes in
 * `take-off-lists.ts`. Ports only (ADR 0002).
 */
import { type EitherResult, PhotoError } from "../photo-error.ts";
import { isHexKey, type RegistryFile, type ViewersFile } from "../membership/records.ts";
import { type RemovePorts, takeOffLists } from "./take-off-lists.ts";
import { err } from "@ekrooh/bare/core";

/** What removing needs beyond the writes; photo-store fills it per album. */
export interface RemoveMemberPorts extends RemovePorts {
  /** Reads the Viewers list again and returns it. */
  refreshViewers(): Promise<ViewersFile["viewers"]>;
  /** The Collaborators list, read again now. */
  readRegistry(): Promise<RegistryFile>;
  /** `key` (lowercase) is one of this phone's own drive keys. */
  isSelf(key: string): boolean;
  /** `key` is still being moved to the album's new key, known or not yet known. */
  stillMoving(key: string): boolean;
  /** A key move is already owed for `key`. */
  moveOwed(key: string): boolean;
}

export interface RemoveMemberOptions {
  /** The drive key as tapped; any letter case. */
  memberKey: string;
  /** This phone is the album's Admin. */
  isAdmin: boolean;
  /** The album was handed to a new Admin. */
  handedOver: boolean;
}

/**
 * Removes one person after the Admin's checks pass: returns the failure before any write,
 * otherwise the result of `takeOffLists`. A failed album write rejects with the same error.
 * Only the Admin may remove, a handed-over album refuses, and the key must be a valid key
 * that is not this phone's own.
 */
export async function removeMember(
  ports: RemoveMemberPorts,
  options: RemoveMemberOptions,
): Promise<EitherResult<{ ok: boolean }>> {
  if (!options.isAdmin) return err(PhotoError.NOT_CREATOR, "Only the Admin can remove a member");
  if (options.handedOver) return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
  if (!isHexKey(options.memberKey)) {
    return err(PhotoError.INVALID_KEY, "Member key must be a 64-char hex key");
  }
  const key = options.memberKey.toLowerCase();
  if (ports.isSelf(key)) return err(PhotoError.INVALID_KEY, "You cannot remove yourself");
  const viewers = await ports.refreshViewers();
  const registry = await ports.readRegistry();
  const onCollaborators = key in registry.members;
  const onViewers = key in viewers;
  const owed = ports.moveOwed(key);
  const isInAlbum = onCollaborators || onViewers || owed || ports.stillMoving(key);
  if (!isInAlbum) return err(PhotoError.NOT_FOUND, "No such member");
  return takeOffLists(ports, {
    memberKey: key,
    isMember: onCollaborators,
    isViewer: onViewers,
    owed,
    removedName: registry.members[key]?.name ?? viewers[key]?.name,
    viewers,
  });
}
