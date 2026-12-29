/**
 * The Admin answers one join request: who may answer, then the person's
 * `admissionMachine` decides whether the answer applies, and its writes are
 * the ones in `answer-request.ts`. Ports only (ADR 0002).
 */
import { acceptAsCollaborator, acceptAsViewer, declineRequest } from "./answer-request.ts";
import type { AdmissionError, AdmissionStart } from "./admission-machine.ts";
import { ErrorCode, err, ok } from "@ekrooh/bare/core";
import { admissionMachine } from "./admission-machine.ts";
import type { AnswerPorts } from "./answer-request.ts";
import { Either } from "@mantaq/utils";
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
import type { RegistryFile } from "../membership/records.ts";
import { replyTo } from "../membership/invites.ts";
import type { Role } from "../membership/membership-machine.ts";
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
  /** They ask with a drive that is still listed, though their accept ended: the ask is answered as if it was not. */
  ownPlace?: OwnPlace;
}

export interface OwnPlace {
  /** Takes that drive off the lists. Called only for an answer that counts. */
  takeOff(): Promise<void>;
}

type WriteResult = EitherResult<{ ok: boolean }>;

interface StartFacts {
  /** The role the key is listed under, when it is on a list. */
  listed: Role | undefined;
  removed: boolean;
  /** A request from them is filed, or the Admin named a key this phone has seen no request for. */
  waiting: boolean;
}

/** A list beats a removal, which beats a waiting request; a request this phone saw and no drive still files is gone. */
function startOf(facts: StartFacts): AdmissionStart {
  if (facts.listed !== undefined) return { kind: "inAlbum", role: facts.listed };
  if (facts.removed) return { kind: "removed" };
  if (facts.waiting) return { kind: "asking" };
  return { kind: "notAsked" };
}

interface LetBackInOptions {
  key: string;
  identity: string | undefined;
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

/** The answer when the machine wrote nothing: the start says why. */
function refusalFor(start: AdmissionStart): WriteResult {
  switch (start.kind) {
    case "inAlbum":
      return err(PhotoError.ALREADY_ENROLLED, "Member already enrolled");
    case "removed":
      return err(PhotoError.NOT_PENDING, "They were removed from this album");
    case "notAsked":
    case "asking":
      return err(PhotoError.REQUEST_CANCELLED, "The request was cancelled");
  }
}

/** The machine sees a refused write as a left carrying its message. */
function toEither(result: WriteResult): Either<AdmissionError, void> {
  const [error] = result;
  if (error) return Either.left({ reason: error.message });
  return Either.right();
}

/**
 * Answers one join request as the Admin: the checks run first, then the requester's `admissionMachine`
 * start decides whether the answer applies. A write that ran returns its own result, and a throwing write
 * rejects; an answer the start forbids returns the matching refusal without writing.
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
  const filed = found.some((request) => request.request.requesterKey === key);
  let listed: Role | undefined;
  if (options.ownPlace) listed = undefined;
  else if (key in registry.members) listed = "member";
  else if (key in ports.viewers()) listed = "reader";
  const waiting = filed || who.identity === undefined;
  const askedBy = options.hasInvite && who.viaInvite ? who.identity : undefined;
  const isRemoved = removedKeys.includes(key);
  // Filed before the Remove, or through a link from before it: a Yes must not let them back in.
  const isRefused = found.some(
    (request) => request.request.requesterKey === key && ports.isRefusedReturn(request),
  );
  // Someone removed is answered, Yes or No, only when they asked again through the invite link.
  const asksAgain = filed && askedBy !== undefined;
  const start = startOf({ listed, removed: isRefused || (isRemoved && !asksAgain), waiting });
  const reply = replyTo({ askedBy, enrolled: false }, { approve: options.approve });
  // The row the Admin tapped must still be the ask held here: same identity, or no ask held and none shown.
  const heldIdentities = [
    who.identity,
    found.find((r) => r.request.requesterKey === key)?.identity,
  ].filter((id): id is string => id !== undefined);
  const isShownAsker =
    heldIdentities.length === 0
      ? options.askedBy === undefined
      : heldIdentities.every((id) => id === options.askedBy);
  const agreed = options.isUnseen === true || isShownAsker;
  const stale = (): WriteResult => err(PhotoError.REQUEST_CANCELLED, "The request was cancelled");
  const askIdentity = reply.kind === "accept" ? reply.identity : undefined;
  const declinedAsk = reply.kind === "decline-ask" ? reply.identity : undefined;

  const pending: { write?: Promise<WriteResult> } = {};
  const actor = admissionMachine.create({
    start,
    port: {
      letIn: (seatRole) => {
        async function seat(): Promise<WriteResult> {
          await options.ownPlace?.takeOff();
          const answer = {
            requesterKey: key,
            identity: askIdentity,
            learned: who.identity,
            registry: options.ownPlace ? await ports.readRegistry() : registry,
            found,
          };
          return seatRole === "reader"
            ? acceptAsViewer(ports, answer)
            : acceptAsCollaborator(ports, answer);
        }
        const write = agreed
          ? letBackIn(ports, { key, identity: who.identity, seat })
          : Promise.resolve(stale());
        pending.write = write;
        return write.then(toEither);
      },
      turnDown: () => {
        async function decline(): Promise<WriteResult> {
          await options.ownPlace?.takeOff();
          declineRequest(ports, { requesterKey: key, askedBy: declinedAsk, found });
          return ok({ ok: true });
        }
        const write = agreed ? decline() : Promise.resolve(stale());
        pending.write = write;
        return write.then(toEither);
      },
      takeOut: () => Promise.resolve(Either.right()),
    },
  });
  if (options.approve) {
    actor.send({ type: "adminAccepted", payload: { role } });
  } else {
    actor.send({ type: "adminDeclined" });
  }
  await actor.settled();
  const written = pending.write;
  if (written !== undefined) return written;
  return refusalFor(start);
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
  const { key, role, name: savedName } = seat;
  const registry = await ports.readRegistry();
  if (key in registry.members || key in ports.viewers()) {
    await ports.forgetFormer(identity, { key });
    ports.changed({ cause: "enroll", memberKey: key });
    ports.deliverAnswers(identity);
    return ok({ ok: true });
  }
  const found = await ports.readRequests();
  const answer = { requesterKey: key, identity, learned: identity, registry, found, savedName };
  return letBackIn(ports, {
    key,
    identity,
    seat: () =>
      role === "reader" ? acceptAsViewer(ports, answer) : acceptAsCollaborator(ports, answer),
  });
}
