import type { PeersReport } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { askBackend } from "../actor-utils";
import type { PeersPort } from "../peers/peers-machine";

/**
 * The Contact support sheet: when it opens, the phone is asked once where it stands with everyone, for the report the
 * person sends. Nothing is asked again while it is open, so the person sends what they read.
 */

const examplePort: PeersPort = {
  report: () =>
    Promise.resolve([undefined, { now: 0, isOnline: true, known: [], answered: [], peers: [] }]),
};

export interface SupportContext {
  /** The peer the person had open. */
  aboutId?: string;
  /** Unset until the phone answered, and when it could not say. */
  peers?: PeersReport;
  /** When the sheet opened, epoch ms. */
  at: number;
}

export interface SupportOptions {
  port?: PeersPort;
}

/** No sheet. */
const closed = state("closed")();
/** The sheet is open and the phone is being asked. */
const reading = state("reading")();
/** The report is on the sheet, to read and then send. */
const showingReport = state("showingReport")();

/** The person asks for support, from a peer's sheet or from Help. */
export const supportOpened = event("SUPPORT_OPENED")<{ aboutId?: string; at: number }>();
/** The person closes the sheet. */
export const supportClosed = event("SUPPORT_CLOSED")();
/** The phone said where it stands with everyone. */
const peersRead = event("PEERS_READ")<{ peers: PeersReport }>();
/** The phone could not say. */
const readFailed = event("READ_FAILED")();

const NOTHING: SupportContext = { at: 0 };

export const supportMachine = machine("support", {
  create: (options: SupportOptions) => {
    const { port = examplePort } = options;
    return Actor({
      inputs: [supportOpened, supportClosed],
      internal: [peersRead, readFailed],
      outputs: [],
      states: [closed, reading, showingReport],
      initial: closed,
      context: NOTHING,
      setup: (m) => {
        m.state(closed)
          /** The sheet opens. */
          .on(supportOpened, {
            to: [reading],
            handler: (e, { context }) => {
              context.set(e.payload);
              return { state: reading };
            },
          });
        m.state(reading)
          /** Asks the phone once where it stands. */
          .effect({
            name: "ask",
            sends: [peersRead, readFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.report(),
                done: (peers: PeersReport) => peersRead.create({ peers }),
                failed: () => readFailed.create(),
              }),
          })
          /** The report names how it stands with each peer. */
          .on(peersRead, {
            to: [showingReport],
            handler: (e, { context }) => {
              context.set({ ...context.get(), peers: e.payload.peers });
              return { state: showingReport };
            },
          })
          /** The report goes without them, and says so. */
          .on(readFailed, { to: [showingReport], handler: () => ({ state: showingReport }) });
        for (const open of [reading, showingReport]) {
          m.state(open)
            /** The sheet goes, and the report with it. */
            .on(supportClosed, {
              to: [closed],
              handler: (_e, { context }) => {
                context.set(NOTHING);
                return { state: closed };
              },
            });
        }
      },
    });
  },
});
