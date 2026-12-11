import { Actor, event, machine, state } from "@mantaq/core";
import { Either } from "@mantaq/utils";
import type { Expectations } from "@mantaq/inspect";
import { isTextJSON } from "../membership/records.ts";
import { withPromise } from "@mantaq/sugar";
import type { Role } from "../membership/membership-machine.ts";

export type AdmissionError = { reason: string };

/**
 * The writes one person's way into and out of an album needs, on the Admin's phone.
 * Each resolves to a left when the write was refused; the machine then goes back to where it was.
 */
export type AdmissionPort = {
  letIn(role: Role): Promise<Either<AdmissionError, void>>;
  turnDown(): Promise<Either<AdmissionError, void>>;
  takeOut(): Promise<Either<AdmissionError, void>>;
};

/** Where the person stands when the Admin's phone reads its lists. */
export type AdmissionStart =
  | { kind: "notAsked" }
  | { kind: "asking" }
  | { kind: "inAlbum"; role: Role }
  | { kind: "removed" };

/** No request from them is filed. */
const notAsked = state("notAsked")();
/** Their request waits on the Admin. */
const asking = state("asking")();
/** The Admin said yes: their seat is being saved. */
const lettingIn = state("lettingIn")<{ role: Role }>();
/** The Admin said no: the answer is being saved. */
const turningDown = state("turningDown")();
/** Listed as a Viewer or a Collaborator. */
const inAlbum = state("inAlbum")<{ role: Role }>();
/** The Admin removed them: they are being taken off the lists. */
const takingOut = state("takingOut")<{ role: Role }>();
/** Removed from the album. A request from the same drive is not answered again. */
const removedFromAlbum = state("removedFromAlbum")();
const removed = removedFromAlbum.final();

/** The Admin's phone read a request from them. */
const requestRead = event("requestRead")();
/** The Admin tapped Accept, as a Viewer (`reader`) or a Collaborator (`member`). */
const adminAccepted = event("adminAccepted")<{
  /** @example "member" */
  role: Role;
}>();
/** The Admin tapped No. */
const adminDeclined = event("adminDeclined")();
/** The Admin tapped Remove. */
const adminRemoved = event("adminRemoved")();

/** Their seat was saved. */
const seatSaved = event("seatSaved")();
/** Their seat could not be saved, so the request still waits. */
const seatFailed = event("seatFailed")<{ reason: string }>();
/** The No was saved. */
const declineSaved = event("declineSaved")();
/** The No could not be saved, so the request still waits. */
const declineFailed = event("declineFailed")<{ reason: string }>();
/** They are off the lists. */
const removalSaved = event("removalSaved")();
/** They could not be taken off the lists, so they stay in the album. */
const removalFailed = event("removalFailed")<{ reason: string }>();

function roleOf(payload: unknown): Role {
  return isTextJSON(payload) && payload.role === "reader" ? "reader" : "member";
}

interface SavingOptions<Ok, Failed> {
  write: () => Promise<Either<AdmissionError, void>>;
  signal: AbortSignal;
  emit: (event: Ok | Failed) => void;
  saved: () => Ok;
  failed: (reason: string) => Failed;
}

/** Saves one write and turns its result into the event that ends the state. */
function saving<Ok, Failed>(options: SavingOptions<Ok, Failed>) {
  return withPromise({
    promise: Promise.resolve().then(options.write),
    signal: options.signal,
    emit: options.emit,
    events: {
      success: (result) =>
        Either.match<typeof result, Ok | Failed>(result, {
          onLeft: (error) => options.failed(error.reason),
          onRight: () => options.saved(),
        }),
      error: (cause) => options.failed(String(cause)),
    },
  });
}

function startState(start: AdmissionStart) {
  switch (start.kind) {
    case "asking":
      return asking;
    case "inAlbum":
      return inAlbum.create({ role: start.role });
    case "removed":
      return removed;
    default:
      return notAsked;
  }
}

/** Used when no port is given, as on the flow page: every write works. */
const previewPort: AdmissionPort = {
  letIn: () => Promise.resolve(Either.right()),
  turnDown: () => Promise.resolve(Either.right()),
  takeOut: () => Promise.resolve(Either.right()),
};

/**
 * One person's way into and out of an album, as the Admin's phone sees it.
 * An event a state does not name is ignored: Accept or No with no request, a request after removal,
 * Remove before they are in. The caller reads the state after `settled()` to see what happened.
 */
export const admissionMachine = machine("admission", {
  create: (options: { port?: AdmissionPort; start?: AdmissionStart }) => {
    const { port = previewPort, start = { kind: "notAsked" } } = options;
    return Actor({
      inputs: [requestRead, adminAccepted, adminDeclined, adminRemoved],
      internal: [seatSaved, seatFailed, declineSaved, declineFailed, removalSaved, removalFailed],
      outputs: [],
      states: [notAsked, asking, lettingIn, turningDown, inAlbum, takingOut, removed],
      initial: startState(start),
      context: {},
      setup: (m) => {
        m.state(notAsked)
          /** Their request is read, so it waits on the Admin. */
          .on(requestRead, { to: [asking], handler: () => ({ state: asking }) });
        m.state(asking)
          /** The Admin said yes, so their seat is saved next. */
          .on(adminAccepted, {
            to: [lettingIn],
            handler: (e) => ({ state: lettingIn.create({ role: e.payload.role }) }),
          })
          /** The Admin said no, so the answer is saved next. */
          .on(adminDeclined, { to: [turningDown], handler: () => ({ state: turningDown }) });
        m.state(lettingIn)
          /** Their seat is saved with the role the Admin chose. */
          .effect({
            name: "letIn",
            sends: [seatSaved, seatFailed],
            fn: (input) =>
              saving({
                write: () => port.letIn(input.state.payload.role),
                signal: input.signal,
                emit: input.emit,
                saved: () => seatSaved.create(),
                failed: (reason) => seatFailed.create({ reason }),
              }),
          })
          /** The seat is saved, so they are in the album. */
          .on(seatSaved, {
            to: [inAlbum],
            handler: (_e, { actor }) => ({
              state: inAlbum.create({ role: roleOf(actor.snapshot().payload) }),
            }),
          })
          /** The seat could not be saved, so their request still waits. */
          .on(seatFailed, { to: [asking], handler: () => ({ state: asking }) });
        m.state(turningDown)
          /** The No is saved. */
          .effect({
            name: "turnDown",
            sends: [declineSaved, declineFailed],
            fn: (input) =>
              saving({
                write: () => port.turnDown(),
                signal: input.signal,
                emit: input.emit,
                saved: () => declineSaved.create(),
                failed: (reason) => declineFailed.create({ reason }),
              }),
          })
          /** The No is saved: no request from them waits now; a newer one is a new request. */
          .on(declineSaved, { to: [notAsked], handler: () => ({ state: notAsked }) })
          /** The No could not be saved, so their request still waits. */
          .on(declineFailed, { to: [asking], handler: () => ({ state: asking }) });
        m.state(inAlbum)
          /** The Admin removed them, so they are taken off the lists next. */
          .on(adminRemoved, {
            to: [takingOut],
            handler: (_e, { actor }) => ({
              state: takingOut.create({ role: roleOf(actor.snapshot().payload) }),
            }),
          });
        m.state(takingOut)
          /** They are taken off the lists. */
          .effect({
            name: "takeOut",
            sends: [removalSaved, removalFailed],
            fn: (input) =>
              saving({
                write: () => port.takeOut(),
                signal: input.signal,
                emit: input.emit,
                saved: () => removalSaved.create(),
                failed: (reason) => removalFailed.create({ reason }),
              }),
          })
          /** They are off the lists, so they are removed. */
          .on(removalSaved, { to: [removed], handler: () => ({ state: removed }) })
          /** Taking them off failed, so they stay with the role they had. */
          .on(removalFailed, {
            to: [inAlbum],
            handler: (_e, { actor }) => ({
              state: inAlbum.create({ role: roleOf(actor.snapshot().payload) }),
            }),
          });
      },
    });
  },
});

/** What fuzzing must always see: a person who is removed ends as removed. */
export const admissionExpectations: Expectations<typeof admissionMachine> = {
  machine: "admission",
  states: {
    removedFromAlbum: { mustSee: [{}] },
  },
};
