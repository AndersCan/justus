import type { OwnComputer } from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { askBackend, type Reply } from "../actor-utils";
import { REPORTS_KEPT, speedsOf, type TrafficReport } from "../peers/peer-speeds";

/**
 * While Settings › Your computers is on screen, the backend is asked each second how far the computers are, so that
 * the bar moves while one long video is saved. On the phone the answers also give how fast it sends to each of them.
 */

export type SentTo = Pick<OwnComputer, "identity" | "sentBytes">;

export interface ComputersWatchPort {
  /** Asks how the computers stand, shows it, and answers what this device sent to each. */
  read(): Promise<Reply<readonly SentTo[]>>;
}

export interface ComputersWatchContext {
  /** The last answers, oldest first. */
  reports: readonly TrafficReport[];
}

export interface ComputersWatchOptions {
  port?: ComputersWatchPort;
  clock: Clock;
}

/** The wait between an answer and the next question. */
export const ASK_AGAIN_MS = 1_000;

const examplePort: ComputersWatchPort = { read: () => Promise.resolve([undefined, []]) };

/** Another page or another app is on screen. */
const away = state("away")();
/** The page came on screen and asks at once. */
const opening = state("opening")();
/** The page shows how it stood at most a second ago. */
const following = state("following")();

/** The page came on screen, or the app did with the page open. */
export const pageShown = event("PAGE_SHOWN")();
/** The page is no longer on screen. */
export const pageHidden = event("PAGE_HIDDEN")();
/** The backend answered. */
const answered = event("ANSWERED")<{ computers: readonly SentTo[] }>();
/** The backend did not answer. */
const notAnswered = event("NOT_ANSWERED")();

interface WaitOptions {
  clock: Clock;
  signal: AbortSignal;
}

/** Never ends once the state was left: the next question is then nobody's. */
function wait(ms: number, options: WaitOptions): Promise<void> {
  const { clock, signal } = options;
  return new Promise((resolve) => {
    clock.setTimeout(ms, { cb: () => resolve(), signal });
  });
}

interface ReportOptions {
  now: number;
  /** The answer before this one. */
  before?: TrafficReport;
}

/** An answer as {@link speedsOf} reads it. */
export function trafficReport(computers: readonly SentTo[], options: ReportOptions): TrafficReport {
  const { now, before } = options;
  const peers = computers.map((computer) => {
    const peer = trafficReportPeerOf(computer);
    const sentBefore = before?.peers.find(({ id }) => id === peer.id)?.traffic?.sent ?? 0;
    // One of its connections closed: what is left was not sent just now.
    return (peer.traffic?.sent ?? 0) < sentBefore ? { id: peer.id } : peer;
  });
  return { now, peers };
}

/** A computer as one peer of a report: its traffic is only what it sent, and only if it sent a count. */
function trafficReportPeerOf(computer: SentTo): TrafficReport["peers"][number] {
  if (computer.sentBytes === undefined) return { id: computer.identity };
  return { id: computer.identity, traffic: { received: 0, sent: computer.sentBytes } };
}

/** How many bytes a second this phone sends to that computer now; undefined until two answers name it with bytes. */
export function sendingSpeed(
  context: ComputersWatchContext,
  options: Pick<OwnComputer, "identity">,
): number | undefined {
  const { identity } = options;
  const named = context.reports.filter((report) =>
    report.peers.some((peer) => peer.id === identity && peer.traffic !== undefined),
  );
  if (named.length < 2) return undefined;
  return speedsOf(context.reports).get(identity)?.sent;
}

export const computersWatchMachine = machine("computersWatch", {
  create: (options: ComputersWatchOptions) => {
    const { port = examplePort, clock } = options;
    const start: ComputersWatchContext = { reports: [] };
    return Actor({
      inputs: [pageShown, pageHidden],
      internal: [answered, notAnswered],
      states: [away, opening, following],
      initial: away,
      clock,
      context: start,
      setup: (m) => {
        m.state(away)
          /** The page opens. */
          .on(pageShown, { to: [opening], handler: () => ({ state: opening }) });

        const question = {
          ask: () => port.read(),
          done: (computers: readonly SentTo[]) => answered.create({ computers }),
          failed: () => notAnswered.create(),
        };
        m.state(opening)
          /** Asks at once: what was read last can be old. */
          .effect({
            name: "ask",
            sends: [answered, notAnswered],
            fn: (input) => askBackend(input, question),
          });
        m.state(following)
          /** Asks again, a second after the last answer. */
          .effect({
            name: "ask",
            sends: [answered, notAnswered],
            fn: (input) => wait(ASK_AGAIN_MS, input).then(() => askBackend(input, question)),
          });

        for (const asking of [opening, following]) {
          m.state(asking)
            /** The next question is on its way. */
            .on(answered, {
              to: [following],
              handler: (e, { context }) => {
                const { reports: earlier } = context.get();
                const before = earlier.at(-1);
                const report = trafficReport(e.payload.computers, { now: clock.now(), before });
                const reports = [...earlier, report].slice(-REPORTS_KEPT);
                context.set({ reports });
                return { state: following };
              },
            })
            /** What was shown stays, and it is asked again. */
            .on(notAnswered, { to: [following], handler: () => ({ state: following }) })
            /** Nothing is asked while nobody looks, and an old speed must not show at the next visit. */
            .on(pageHidden, {
              to: [away],
              handler: (_e, { context }) => {
                context.set(start);
                return { state: away };
              },
            });
        }
      },
    });
  },
});
