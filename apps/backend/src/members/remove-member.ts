/**
 * The Admin removes one person from an album: who may, then the person's
 * `admissionMachine` takes them out with the writes in `take-off-lists.ts`.
 * Ports only (ADR 0002).
 */
import { type AdmissionError, admissionMachine, type AdmissionStart } from "./admission-machine.ts";
import { type EitherResult, PhotoError } from "../photo-error.ts";
import { isHexKey, type RegistryFile, type ViewersFile } from "../membership/records.ts";
import { type RemovePorts, takeOffLists } from "./take-off-lists.ts";
import { Either } from "@mantaq/utils";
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

interface StartOptions {
  onCollaborators: boolean;
  onViewers: boolean;
  moving: boolean;
}

function startOf(options: StartOptions): AdmissionStart {
  if (options.onCollaborators) return { kind: "inAlbum", role: "member" };
  if (options.onViewers || options.moving) return { kind: "inAlbum", role: "reader" };
  return { kind: "notAsked" };
}

function toEither(result: EitherResult<{ ok: boolean }>): Either<AdmissionError, void> {
  const [error] = result;
  return error ? Either.left({ reason: error.message }) : Either.right();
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
  const moving = ports.stillMoving(key) || ports.moveOwed(key);
  const start = startOf({ onCollaborators, onViewers, moving });
  let written: Promise<EitherResult<{ ok: boolean }>> | undefined;
  const actor = admissionMachine.create({
    start,
    port: {
      letIn: () => Promise.resolve(Either.left({ reason: "letIn is not used when removing" })),
      turnDown: () =>
        Promise.resolve(Either.left({ reason: "turnDown is not used when removing" })),
      takeOut: () => {
        written = takeOffLists(ports, {
          memberKey: key,
          isMember: onCollaborators,
          isViewer: onViewers,
          owed: ports.moveOwed(key),
          removedName: registry.members[key]?.name ?? viewers[key]?.name,
          viewers,
        });
        return written.then(toEither);
      },
    },
  });
  actor.send({ type: "adminRemoved" });
  await actor.settled();
  if (written === undefined) return err(PhotoError.NOT_FOUND, "No such member");
  return written;
}
