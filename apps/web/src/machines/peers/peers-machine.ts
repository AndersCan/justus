import type { PeersReport } from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { askBackend, type Reply } from "../actor-utils";
import { shownPeer, type ShownPeer } from "./own-computers";
import { REPORTS_KEPT } from "./peer-speeds";

/**
 * The Peers page: while it is on screen the phone is asked each second where it stands with everyone. Asking also makes
 * it look again for who is missing, so nothing is asked once the page is left.
 */

export interface PeersPort {
  report(): Promise<Reply<PeersReport>>;
}

const NOBODY: PeersReport = { now: 0, isOnline: true, known: [], answered: [], peers: [] };
const examplePort: PeersPort = { report: () => Promise.resolve([undefined, NOBODY]) };

export interface PeersContext {
  /** The last reports, oldest first: the newest is what the page shows, the others give the speeds. */
  reports: readonly PeersReport[];
  /** Whose sheet is open. */
  openId?: string;
}

export interface PeersOptions {
  port?: PeersPort;
  clock?: Clock;
}

/** The wait between an answer and the next question. */
export const ASK_AGAIN_MS = 1_000;
/** After a longer silence the speeds start anew: what moved meanwhile says nothing of now. */
export const MOST_GAP_MS = 10_000;

/** Another page is on screen. */
const away = state("away")();
/** The page came on screen and waits for an answer. */
const opening = state("opening")();
/** Everyone, with how the phone reaches them, as it stood at most a second ago. */
const showing = state("showing")();
/** The phone could not say, and is asked again. What was shown stays. */
const couldNotRead = state("couldNotRead")();
/** Another app is in front. The page waits as it was, as the person may be asking a peer to open Justus. */
const outOfSight = state("outOfSight")();

/** The page came on screen, or the app did with the page open. */
export const pageOpened = event("PAGE_OPENED")();
/** Another page came on screen. */
export const pageLeft = event("PAGE_LEFT")();
/** Another app came in front. */
export const appHidden = event("APP_HIDDEN")();
/** The person taps a peer. */
export const peerTapped = event("PEER_TAPPED")<{ id: string }>();
/** The person closes the sheet. */
export const sheetClosed = event("SHEET_CLOSED")();
/** The phone said where it stands with everyone. */
const reportRead = event("REPORT_READ")<{ report: PeersReport }>();
/** The phone could not say. */
const readFailed = event("READ_FAILED")();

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

interface WithReportOptions {
  report: PeersReport;
}

function withReport(context: PeersContext, options: WithReportOptions): PeersContext {
  const { report } = options;
  const { openId } = context;
  const last = newestReport(context);
  const isFollowing = last !== undefined && report.now - last.now <= MOST_GAP_MS;
  const earlier = isFollowing ? context.reports : [];
  const reports = [...earlier, report].slice(-REPORTS_KEPT);
  const isStillThere = openId !== undefined && shownPeer(report.peers, { id: openId });
  return { reports, ...(isStillThere && { openId }) };
}

export const peersMachine = machine("peers", {
  create: (options: PeersOptions) => {
    const { port = examplePort, clock } = options;
    const start: PeersContext = { reports: [] };
    return Actor({
      inputs: [pageOpened, pageLeft, appHidden, peerTapped, sheetClosed],
      internal: [reportRead, readFailed],
      outputs: [],
      states: [away, opening, showing, couldNotRead, outOfSight],
      initial: away,
      clock,
      context: start,
      setup: (m) => {
        m.state(away)
          /** The page opens. */
          .on(pageOpened, { to: [opening], handler: () => ({ state: opening }) });

        const question = {
          ask: () => port.report(),
          done: (report: PeersReport) => reportRead.create({ report }),
          failed: () => readFailed.create(),
        };
        m.state(opening)
          /** Asks the phone at once where it stands. */
          .effect({
            name: "ask",
            sends: [reportRead, readFailed],
            fn: (input) => askBackend(input, question),
          });
        m.state(showing)
          /** Asks the phone again, a second after its last answer. */
          .effect({
            name: "ask",
            sends: [reportRead, readFailed],
            fn: (input) => wait(ASK_AGAIN_MS, input).then(() => askBackend(input, question)),
          });
        m.state(couldNotRead)
          /** Asks the phone again, a second after it could not say. */
          .effect({
            name: "ask",
            sends: [reportRead, readFailed],
            fn: (input) => wait(ASK_AGAIN_MS, input).then(() => askBackend(input, question)),
          });

        for (const asking of [opening, showing, couldNotRead]) {
          m.state(asking)
            /** The page shows how it stands now, and the next question is on its way. */
            .on(reportRead, {
              to: [showing],
              handler: (e, { context }) => {
                context.set(withReport(context.get(), { report: e.payload.report }));
                return { state: showing };
              },
            })
            /** The page says so, above what it showed. */
            .on(readFailed, { to: [couldNotRead], handler: () => ({ state: couldNotRead }) })
            /** Nothing is asked while nobody looks. */
            .on(appHidden, { to: [outOfSight], handler: () => ({ state: outOfSight }) });
        }

        m.state(outOfSight)
          /** The app is back, and the page asks at once. */
          .on(pageOpened, { to: [opening], handler: () => ({ state: opening }) });

        for (const open of [opening, showing, couldNotRead, outOfSight]) {
          m.state(open)
            /** Nothing is asked any more, and an old picture must not show at the next visit. */
            .on(pageLeft, {
              to: [away],
              handler: (_e, { context }) => {
                context.set(start);
                return { state: away };
              },
            })
            /** Their sheet opens. */
            .on(peerTapped, {
              to: [],
              handler: (e, { context }) => {
                context.set({ ...context.get(), openId: e.payload.id });
                return {};
              },
            })
            /** The page is whole again, with nobody opened. */
            .on(sheetClosed, {
              to: [],
              handler: (_e, { context }) => {
                context.set({ reports: context.get().reports });
                return {};
              },
            });
        }
      },
    });
  },
});

/** What the page shows: nothing before the first report. */
export function newestReport(context: PeersContext): PeersReport | undefined {
  return context.reports.at(-1);
}

/** Whose sheet is open: a peer's, or that of the group of own computers. */
export function openPeer(context: PeersContext): ShownPeer | undefined {
  const peers = newestReport(context)?.peers ?? [];
  return context.openId === undefined ? undefined : shownPeer(peers, { id: context.openId });
}
