/**
 * The Admin answers one join request: who may answer, then whether the answer
 * applies, then the writes in `answer-request.ts`. Ports only (ADR 0002).
 */
import { acceptAsCollaborator, acceptAsViewer, declineRequest } from "./answer-request.ts";
import { ErrorCode, err, ok } from "@ekrooh/bare/core";
import type { AnswerPorts } from "./answer-request.ts";
import type { EitherResult } from "../photo-error.ts";
import type { FoundJoinRequest } from "../membership/join.ts";
import { isHexKey } from "../membership/records.ts";
import type { P2pLog } from "../p2p-log.ts";
import { PhotoError } from "../photo-error.ts";
import {
  addRemovedPerson,
  dropRemovedPerson,
  readRemovedPeople,
} from "../albums/removed-people.ts";
import type { RegistryFile, Role } from "../membership/records.ts";
import { replyTo } from "../membership/invites.ts";
import type { Seat } from "../albums/person-in-album-machine.ts";

/** What answering needs beyond the writes; photo-store fills it per album. */
export interface RespondPorts extends AnswerPorts {
  /** The requests on the requesters' drives, read again now. */
  readRequests(): Promise<FoundJoinRequest[]>;
  /** The Collaborators list, read again now. */
  readRegistry(): Promise<RegistryFile>;
  /** What this phone learned this session about `requesterKey` (lowercase): the identity behind it (set once this phone saw the request), and whether it asked through an invite link. */
  requester(requesterKey: string): { identity: string | undefined; viaInvite: boolean };
  /** The ask is from somebody removed, and not made through a link newer than the Remove. */
  isRefusedReturn(request: FoundJoinRequest): boolean;
  /** The saved answer to `identity`'s ask through a link is Yes. */
  isAccepted(identity: string): boolean;
  /** Another album on this phone has the drive `requesterKey` (lowercase). */
  isInAnotherAlbum(requesterKey: string): boolean;
  /** The person is blocked on this phone now. */
  isBlocked(identity: string): boolean;
  /** Takes back a saved yes whose drive proves another identity: the seat is told failed and the yes is cleared. */
  dropSavedAccept(identity: string): void;
  log: P2pLog;
}

export interface RespondOptions {
  /** The drive key as tapped; any letter case. */
  requesterKey: string;
  approve: boolean;
  /** "reader" seats a Viewer, "member" a Collaborator; anything else is refused. */
  role: string;
  /** This phone is the album's Admin. */
  isAdmin: boolean;
  /** The album was handed to a new Admin. */
  handedOver: boolean;
  /** The album has a live invite link. */
  hasInvite: boolean;
  /** The identity the tapped row showed, or none when the row shows none. */
  askedBy?: string;
  /** The caller chose the key itself, with no row shown to a person: `askedBy` is not compared. Never set for an answer tapped in the app. */
  isUnseen?: boolean;
  /** The ask as the tapped row showed it. A No counts by it while this phone has not read the ask since it started: the asker may connect later. */
  asked?: FoundJoinRequest;
  /** The Admin lets them in with Sharing off. */
  isSharingOff?: boolean;
  /** They ask with a drive that is still listed, though their accept ended: the ask is answered as if it was not. */
  ownPlace?: OwnPlace;
}

export interface OwnPlace {
  /** Takes that drive off the lists. Called only for an answer that counts. */
  takeOff(): Promise<void>;
}

type WriteResult = EitherResult<{ ok: boolean }>;

interface StandingFacts {
  /** On the Collaborators or the Viewers list. */
  isListed: boolean;
  isRemoved: boolean;
  /** A request from them is filed, or the Admin named a key this phone has seen no request for. */
  isWaiting: boolean;
}

/** Why no answer applies to them, or undefined when one does. A list beats a removal, which beats a waiting request; a request this phone saw and no drive still files is gone. */
function refusalFor(facts: StandingFacts): WriteResult | undefined {
  if (facts.isListed) return err(PhotoError.ALREADY_ENROLLED, "Member already enrolled");
  if (facts.isRemoved) {
    return err(PhotoError.NOT_PENDING, "They were removed from this album");
  }
  return facts.isWaiting ? undefined : cancelled();
}

/** Their yes would not say whose drive it is: an ask is made with a drive of its own. */
function notTheirDrive(): WriteResult {
  return err(PhotoError.INVALID_KEY, "The request names a drive of another album");
}

function cancelled(): WriteResult {
  return err(PhotoError.REQUEST_CANCELLED, "The request was cancelled");
}

interface IsAskedAnewOptions {
  /** The asks filed under its key now. */
  filed: readonly FoundJoinRequest[];
}

/** Whether the ask the row showed is over: only another one is filed under its key now, which nobody has seen. A plain ask is another one at any other time, since their clock can go back; an ask through a link only at a later one. */
function isAskedAnew(shown: FoundJoinRequest, options: IsAskedAnewOptions): boolean {
  const { filed } = options;
  const { requestedAt } = shown.request;
  const isStillFiled = filed.some(({ viaInvite, request }) => {
    if (viaInvite !== shown.viaInvite) return false;
    return viaInvite ? request.requestedAt <= requestedAt : request.requestedAt === requestedAt;
  });
  return filed.length > 0 && !isStillFiled;
}

interface LetBackInOptions {
  key: string;
  identity: string;
  /** Writes them on the list. */
  seat: () => Promise<WriteResult>;
}

/** Takes the person off the removed note, then seats them: the other order would tell someone in the album they were removed. A seat that fails or throws puts back every entry taken off. */
async function letBackIn(ports: RespondPorts, options: LetBackInOptions): Promise<WriteResult> {
  const { key, identity, seat } = options;
  const { folderDrive, log } = ports;
  const [noteError, dropped] = await dropRemovedPerson(folderDrive, { key, identity, log });
  if (noteError) return err(ErrorCode.HOST_ERROR, `Cannot accept: ${noteError.reason}`);
  let isSeated = false;
  try {
    const seated = await seat();
    isSeated = !seated[0];
    return seated;
  } finally {
    if (!isSeated) {
      for (const person of dropped) {
        await addRemovedPerson(folderDrive, { ...person, log });
      }
    }
  }
}

/**
 * Answers one join request as the Admin: the checks run first, then where the requester stands decides
 * whether the answer applies. A write that ran returns its own result, and a throwing write rejects;
 * an answer that does not apply returns the matching refusal without writing.
 */
export async function respond(
  ports: RespondPorts,
  options: RespondOptions,
): Promise<EitherResult<{ ok: boolean }>> {
  if (options.role !== "reader" && options.role !== "member") {
    return err(PhotoError.INVALID_ROLE, "Role must be reader or member");
  }
  if (!options.isAdmin) {
    return err(PhotoError.NOT_CREATOR, "Only the creator can respond to requests");
  }
  if (options.handedOver) {
    return err(PhotoError.HANDOVER_REFUSED, "The album has been handed over");
  }
  if (!isHexKey(options.requesterKey)) {
    return err(PhotoError.INVALID_KEY, "Requester key must be a 64-char hex key");
  }
  const key = options.requesterKey.toLowerCase();
  const role: Role = options.role;
  const found = await ports.readRequests();
  const registry = await ports.readRegistry();
  const removedKeys = await readRemovedPeople(ports.folderDrive, { log: ports.log });
  // Nobody is let in on a list of removed people that could not be read.
  if (removedKeys === undefined) {
    return err(PhotoError.SAVED_DATA_UNREADABLE, "The list of removed people cannot be read");
  }
  const who = ports.requester(key);
  const filedAsks = found.filter((request) => request.request.requesterKey === key);
  const filed = filedAsks.length > 0;
  const isListed = !options.ownPlace && (key in registry.members || key in ports.viewers());
  const isWaiting = filed || who.identity === undefined;
  // Not read since the start: a Yes needs the asker's phone, a No does not.
  const isUnread = !options.approve && !filed && who.identity === undefined;
  const unread = isUnread ? options.asked : undefined;
  const asker = unread ?? who;
  const askedBy = options.hasInvite && asker.viaInvite ? asker.identity : undefined;
  const isRemoved = removedKeys.includes(key);
  // Filed before the Remove, or through a link from before it: a Yes must not let them back in.
  const isRefused = found.some(
    (request) => request.request.requesterKey === key && ports.isRefusedReturn(request),
  );
  // Someone removed is answered, Yes or No, only when they asked again through the invite link.
  const asksAgain = (filed || unread !== undefined) && askedBy !== undefined;
  const refusal = refusalFor({
    isListed,
    isRemoved: isRefused || (isRemoved && !asksAgain),
    isWaiting,
  });
  if (refusal) return refusal;
  // The row the Admin tapped must still be the ask held here: same identity, or no ask held and none shown.
  const heldIdentities = [
    asker.identity,
    found.find((r) => r.request.requesterKey === key)?.identity,
  ].filter((id): id is string => id !== undefined);
  const isShownAsker =
    heldIdentities.length === 0
      ? options.askedBy === undefined
      : heldIdentities.every((id) => id === options.askedBy);
  if (options.isUnseen !== true && !isShownAsker) return cancelled();

  const reply = replyTo({ askedBy, enrolled: false }, { approve: options.approve });
  if (!options.approve) {
    if (options.asked && isAskedAnew(options.asked, { filed: filedAsks })) return cancelled();
    // Let in meanwhile, perhaps with another drive: the No is saved by person, and would take the place of the Yes.
    const isLetIn = askedBy !== undefined && ports.isAccepted(askedBy);
    if (unread && isLetIn) return cancelled();
    await options.ownPlace?.takeOff();
    const declinedAsk = reply.kind === "decline-ask" ? reply.identity : undefined;
    const asks = unread ? [unread] : found;
    declineRequest(ports, { requesterKey: key, askedBy: declinedAsk, found: asks });
    return ok({ ok: true });
  }
  const identity = heldIdentities[0];
  // Nobody is listed without it being known whose drive it is.
  if (identity === undefined) return cancelled();
  if (ports.isInAnotherAlbum(key)) return notTheirDrive();
  // A yes names the phone that asked: a drive that proves another identity seats nobody. Unproven (undefined) goes on as before.
  const proven = await ports.identityOfRequester(key);
  if (proven !== undefined && proven !== identity) {
    return err(PhotoError.REQUEST_CANCELLED, "Their drive does not prove this identity");
  }
  // Blocked while the drive was read: nobody is seated.
  if (ports.isBlocked(identity)) return err(PhotoError.REQUEST_CANCELLED, "They are blocked");
  async function seat(): Promise<WriteResult> {
    await options.ownPlace?.takeOff();
    const answer = {
      requesterKey: key,
      identity: reply.kind === "accept" ? reply.identity : undefined,
      learned: identity,
      registry: options.ownPlace ? await ports.readRegistry() : registry,
      found,
      isSharingOff: options.isSharingOff,
    };
    return role === "reader" ? acceptAsViewer(ports, answer) : acceptAsCollaborator(ports, answer);
  }
  return letBackIn(ports, { key, identity, seat });
}

export interface FinishAcceptOptions {
  identity: string;
  seat: Seat;
}

/** Finishes a yes that was cut short: every write again, as each does nothing when it is done already. */
export async function finishAccept(
  ports: RespondPorts,
  options: FinishAcceptOptions,
): Promise<WriteResult> {
  const { identity, seat } = options;
  const { key, role, name: savedName, isSharingOff } = seat;
  if (ports.isInAnotherAlbum(key)) return notTheirDrive();
  const registry = await ports.readRegistry();
  if (key in registry.members || key in ports.viewers()) {
    await ports.forgetFormer(identity, { key });
    ports.changed({ cause: "enroll", memberKey: key });
    ports.deliverAnswers(identity);
    return ok({ ok: true });
  }
  // A saved yes whose drive now proves another identity seats nobody, and is not retried at the next start.
  const proven = await ports.identityOfRequester(key);
  if (proven !== undefined && proven !== identity) {
    ports.dropSavedAccept(identity);
    return err(PhotoError.REQUEST_CANCELLED, "Their drive does not prove this identity");
  }
  if (ports.isBlocked(identity)) return err(PhotoError.REQUEST_CANCELLED, "They are blocked");
  const found = await ports.readRequests();
  const answer = {
    requesterKey: key,
    identity,
    learned: identity,
    registry,
    found,
    savedName,
    isSharingOff,
  };
  return letBackIn(ports, {
    key,
    identity,
    seat: () =>
      role === "reader" ? acceptAsViewer(ports, answer) : acceptAsCollaborator(ports, answer),
  });
}
