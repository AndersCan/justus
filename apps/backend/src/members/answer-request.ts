/**
 * Answering one join request on the Admin's phone: the writes and records an
 * Accept or a No makes. Which answer is allowed is decided by `respond.ts`.
 * Ports only (ADR 0002).
 */
import { err, ErrorCode, ok } from "@ekrooh/bare/core";
import type { Seat } from "../albums/person-in-album-machine.ts";
import type { RegistryFile, ViewersFile } from "../membership/records.ts";
import { acceptJoinRequest } from "../membership/join.ts";
import type { Drive } from "../ports/drive-store.ts";
import type { EitherResult } from "../photo-error.ts";
import type { FoundJoinRequest } from "../membership/join.ts";
import { PhotoError } from "../photo-error.ts";
import { seatViewer } from "../membership/viewers.ts";

/** What the web app is told changed. */
export type MemberChange = { cause: "request" | "enroll"; memberKey?: string };

export interface RecordAnswerOptions {
  answer: "accepted" | "declined";
  /** What a yes gives them, saved with it so that a yes cut short is finished at the next start. */
  seat?: Seat;
}

export interface SeatForOptions {
  /** The Collaborators list the seat is added to. */
  registry: RegistryFile;
}

export interface LoadMemberDriveOptions {
  /** Their name on the Collaborators list. */
  name: string;
}

export interface ForgetFormerOptions {
  /** Lowercase hex drive key they are in the album with. */
  key: string;
}

/** What answering one request needs from the album; photo-store fills it per album. */
export interface AnswerPorts {
  /** The album's own drive: both lists are written to it. */
  folderDrive: Drive;
  /** The Viewers list as this phone holds it. */
  viewers(): ViewersFile["viewers"];
  /** Keeps the Viewers list just written, so the next read sees it. */
  keepViewers(viewers: ViewersFile["viewers"]): void;
  /** Records `answer` for `identity` and returns a function that takes it back, with everything the answer cleared. */
  recordAnswer(identity: string, options: RecordAnswerOptions): () => void;
  /** Remembers which ask a No closed, so a newer ask is a new request, and who was turned down, for the declined line. */
  rememberDeclinedAsk(asked: FoundJoinRequest): void;
  /** Keeps a No to a plain request, so it stays unlisted across restarts until the asker asks again. */
  rememberDeniedAsk(denied: FoundJoinRequest): void;
  /** An accept ends the plain No kept for this requester. */
  forgetDeniedAsk(requesterKey: string): void;
  /** For the rest of this session a request from `requesterKey` is not listed. */
  denyForSession(requesterKey: string): void;
  /** The colour of a new seat. */
  seatFor(identity: string | undefined, options: SeatForOptions): { color: number };
  /** The identity the requester's own drive proves in `/device.json`, undefined when it proves none. */
  identityOfRequester(requesterKey: string): Promise<string | undefined>;
  /** Opens and watches a new Collaborator's drive. */
  loadMemberDrive(requesterKey: string, options: LoadMemberDriveOptions): Promise<void>;
  /** The person is back in the album with drive `key`: no longer listed as removed or former, and no unfinished Remove takes them off again. */
  forgetFormer(identity: string, options: ForgetFormerOptions): Promise<void>;
  changed(change: MemberChange): void;
  /** Sends what is owed to `identity`, in the background. */
  deliverAnswers(identity: string): void;
}

export interface DeclineOptions {
  /** Lowercase hex drive key of the request. */
  requesterKey: string;
  /** The identity that asked through the album's live invite link; undefined for a plain request. */
  askedBy: string | undefined;
  /** The requests found on the requesters' drives, read for this answer. */
  found: readonly FoundJoinRequest[];
}

/**
 * Says No to one request. With `askedBy`, the asker is recorded as declined and told; without it, the request is denied for this session. Synchronous; never throws.
 */
export function declineRequest(ports: AnswerPorts, options: DeclineOptions): void {
  const { requesterKey, askedBy, found } = options;
  if (askedBy === undefined) {
    const plain = found.find((f) => f.request.requesterKey === requesterKey && !f.viaInvite);
    if (plain) ports.rememberDeniedAsk(plain);
    else ports.denyForSession(requesterKey);
    ports.changed({ cause: "request" });
    return;
  }
  ports.recordAnswer(askedBy, { answer: "declined" });
  const asked = found.find((f) => f.request.requesterKey === requesterKey && f.viaInvite);
  if (asked) ports.rememberDeclinedAsk(asked);
  ports.changed({ cause: "request" });
  ports.deliverAnswers(askedBy);
}

export interface AcceptOptions {
  /** Lowercase hex drive key of the request. */
  requesterKey: string;
  /** The identity whose ask this Accept answers; it is recorded as accepted and told. Required for a Viewer; undefined for a Collaborator with no ask through a live link. */
  identity: string | undefined;
  /** Who asked, by whichever way. */
  learned: string;
  /** The Collaborators list, read for this answer. */
  registry: RegistryFile;
  /** The requests found on the requesters' drives, read for this answer. */
  found: readonly FoundJoinRequest[];
  /** Their name as saved with a yes that was cut short. */
  savedName?: string;
  /** The Admin lets them in with Sharing off. */
  isSharingOff?: boolean;
}

/**
 * Seats the requester as a Viewer. The accept is recorded first and taken back if the Viewers write fails, so no one holds the key without a seat.
 * Needs an `identity`: without one it fails with VIEWER_NEEDS_INVITE and touches no port. `learned` is ignored.
 */
export async function acceptAsViewer(
  ports: AnswerPorts,
  options: AcceptOptions,
): Promise<EitherResult<{ ok: boolean }>> {
  const { requesterKey, identity, registry, found, savedName, isSharingOff } = options;
  if (identity === undefined) {
    return err(
      PhotoError.VIEWER_NEEDS_INVITE,
      "Only someone who asked through an invite link can join as a Viewer",
    );
  }
  const undo = ports.recordAnswer(identity, {
    answer: "accepted",
    seat: seatOf(options, { role: "reader" }),
  });
  const { color } = ports.seatFor(identity, { registry });
  const [seatError, seated] = await seatViewer(ports.folderDrive, {
    viewers: { version: 1, viewers: ports.viewers() },
    registry,
    requesterKey,
    requests: requestsOf(found),
    savedName,
    color,
    isSharingOff,
  });
  if (seatError) {
    undo();
    if (seatError.kind === "already-enrolled") {
      return err(PhotoError.ALREADY_ENROLLED, seatError.message);
    }
    return err(ErrorCode.HOST_ERROR, "Cannot add the Viewer: " + seatError.message);
  }
  ports.keepViewers(seated.viewers.viewers);
  ports.forgetDeniedAsk(requesterKey);
  await ports.forgetFormer(identity, { key: requesterKey });
  ports.changed({ cause: "enroll", memberKey: requesterKey });
  ports.deliverAnswers(identity);
  return ok({ ok: true });
}

/**
 * Seats the requester as a Collaborator, loads their drive and forgets the identity they were before. With an `identity`, the accept is recorded first and taken back if the registry write fails.
 */
export async function acceptAsCollaborator(
  ports: AnswerPorts,
  options: AcceptOptions,
): Promise<EitherResult<{ ok: boolean }>> {
  const { requesterKey, identity, learned, registry, found, savedName, isSharingOff } = options;
  // A yes names the phone that asked: a drive that proves another identity seats nobody. Unproven (undefined) goes on as before.
  if (identity !== undefined) {
    const proven = await ports.identityOfRequester(requesterKey);
    if (proven !== undefined && proven !== identity) {
      return err(PhotoError.REQUEST_CANCELLED, "Their drive does not prove this identity");
    }
  }
  let undo: (() => void) | undefined;
  if (identity !== undefined) {
    undo = ports.recordAnswer(identity, {
      answer: "accepted",
      seat: seatOf(options, { role: "member" }),
    });
  }
  const { color } = ports.seatFor(identity, { registry });
  const [joinError, joined] = await acceptJoinRequest(ports.folderDrive, {
    registry,
    requesterKey,
    requests: requestsOf(found),
    savedName,
    color,
    isSharingOff,
  });
  if (joinError) {
    undo?.();
    if (joinError.kind === "already-enrolled") {
      return err(PhotoError.ALREADY_ENROLLED, joinError.message);
    }
    return err(ErrorCode.HOST_ERROR, "Cannot enroll the member: " + joinError.message);
  }
  await ports.loadMemberDrive(requesterKey, { name: joined.member.name });
  ports.forgetDeniedAsk(requesterKey);
  await ports.forgetFormer(identity ?? learned, { key: requesterKey });
  ports.changed({ cause: "enroll", memberKey: requesterKey });
  if (identity !== undefined) ports.deliverAnswers(identity);
  return ok({ ok: true });
}

/** What a yes to this request has to write. */
function seatOf(answer: AcceptOptions, options: Pick<Seat, "role">): Seat {
  const { requesterKey, found, savedName, isSharingOff } = answer;
  const asked = requestsOf(found).find((request) => request.requesterKey === requesterKey);
  const name = asked?.requesterName ?? savedName;
  return {
    key: requesterKey,
    role: options.role,
    ...(name !== undefined && { name }),
    ...(isSharingOff && { isSharingOff }),
  };
}

/** The join requests themselves, without the identity each was found under. */
function requestsOf(found: readonly FoundJoinRequest[]): FoundJoinRequest["request"][] {
  return found.map((f) => f.request);
}
