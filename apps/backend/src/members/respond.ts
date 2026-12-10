/**
 * The Admin answers one join request: who may answer, which answer the
 * request allows, then the writes in `answer-request.ts`. Ports only (ADR 0002).
 */
import { acceptAsCollaborator, acceptAsViewer, declineRequest } from "./answer-request.ts";
import { err, ok } from "@ekrooh/bare/core";
import type { AnswerPorts } from "./answer-request.ts";
import type { EitherResult } from "../photo-error.ts";
import type { FoundJoinRequest } from "../membership/join.ts";
import { isHexKey } from "../membership/records.ts";
import { PhotoError } from "../photo-error.ts";
import type { RegistryFile } from "../membership/records.ts";
import { replyTo } from "../membership/invites.ts";

/** What answering needs beyond the writes; photo-store fills it per album. */
export interface RespondPorts extends AnswerPorts {
  /** The requests on the requesters' drives, read again now. */
  readRequests(): Promise<FoundJoinRequest[]>;
  /** The Collaborators list, read again now. */
  readRegistry(): Promise<RegistryFile>;
  /** What this phone learned this session about `requesterKey` (lowercase): the identity behind it (set once this phone saw the request), and whether it asked through an invite link. */
  requester(requesterKey: string): { identity: string | undefined; viaInvite: boolean };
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
}

/**
 * Answers one join request as the Admin. A failed check returns before any port is called;
 * a No is recorded (declineRequest), a Yes seats a Viewer for role "reader" or a Collaborator for "member".
 * The key is lowercased before use. Cancelled requests and already-enrolled requesters come back as errors.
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
  const found = await ports.readRequests();
  const registry = await ports.readRegistry();
  const who = ports.requester(key);
  const filed = found.some((request) => request.request.requesterKey === key);
  const enrolled = key in registry.members;
  const seatedAsViewer = key in ports.viewers();
  const onList = enrolled || seatedAsViewer;
  const unfiled = who.identity !== undefined && !filed;
  if (unfiled && !onList) {
    return err(PhotoError.REQUEST_CANCELLED, "The request was cancelled");
  }
  const askedBy = options.hasInvite && who.viaInvite ? who.identity : undefined;
  const reply = replyTo({ askedBy, enrolled }, { approve: options.approve });
  if (reply.kind === "decline-ask") {
    declineRequest(ports, { requesterKey: key, askedBy: reply.identity, found });
    return ok({ ok: true });
  }
  if (reply.kind === "decline") {
    declineRequest(ports, { requesterKey: key, askedBy: undefined, found });
    return ok({ ok: true });
  }
  if (reply.kind === "already-enrolled" || seatedAsViewer) {
    return err(PhotoError.ALREADY_ENROLLED, "Member already enrolled");
  }
  const answer = {
    requesterKey: key,
    identity: reply.identity,
    learned: who.identity,
    registry,
    found,
  };
  if (options.role === "reader") return acceptAsViewer(ports, answer);
  return acceptAsCollaborator(ports, answer);
}
