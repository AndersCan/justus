import type { ComputersSummary, OwnComputer } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";

/**
 * This person's own computers, as the backend said last: which there are, how far each is with the
 * albums, and on a computer whose it is. Settings › Your computers shows them, and a sheet for one.
 */

type OwnComputersContext = { summary?: ComputersSummary };

const nothingRead: OwnComputersContext = {};

/** The list shows. */
const listingComputers = state("listingComputers")();
/** The sheet of one computer: how far it is, its name and Remove. */
const showingComputer = state("showingComputer")<{ identity: string }>();

/** The backend said how the computers stand. */
export const computersRead = event("computersRead")<{ summary: ComputersSummary }>();
/** The person taps a computer. */
export const openComputer = event("openComputer")<{ identity: string }>();
/** The person closes the sheet. */
export const closeComputer = event("closeComputer")();

interface ComputerOptions {
  identity: string;
}

/** The computer as the backend said last. The sheet asks here, so that it follows the count. */
export function computerIn(
  context: OwnComputersContext,
  options: ComputerOptions,
): OwnComputer | undefined {
  return context.summary?.computers.find(({ identity }) => identity === options.identity);
}

export const ownComputersMachine = machine("ownComputers", {
  create: () =>
    Actor({
      inputs: [computersRead, openComputer, closeComputer],
      states: [listingComputers, showingComputer],
      initial: listingComputers,
      context: nothingRead,
      setup: (m) => {
        m.state(listingComputers)
          /** The newest word counts. */
          .on(computersRead, {
            handler: (e, { context }) => {
              context.set(e.payload);
              return {};
            },
          })
          /** The sheet opens, for a computer that is still there. */
          .on(openComputer, {
            to: [showingComputer],
            handler: (e, { context }) => {
              const isThere = computerIn(context.get(), e.payload) !== undefined;
              return isThere ? { state: showingComputer.create(e.payload) } : {};
            },
          });

        m.state(showingComputer)
          /** The sheet follows its computer, and closes when that was removed. */
          .on(computersRead, {
            to: [listingComputers],
            handler: (e, { state: current, context }) => {
              context.set(e.payload);
              const isThere = computerIn(e.payload, current.payload) !== undefined;
              return isThere ? {} : { state: listingComputers };
            },
          })
          /** Back to the list. */
          .on(closeComputer, {
            to: [listingComputers],
            handler: () => ({ state: listingComputers }),
          });
      },
    }),
});
