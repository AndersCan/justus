import { Actor, event, machine, state } from "@mantaq/core";
import { onPageChange } from "../router-machine";

/** The sheet that says what the Peers page shows: open while the person reads it. */

/** No sheet. */
const closed = state("closed")();
/** The sheet is on screen. */
const open = state("open")();

/** The person taps the question mark beside the title. */
const explainOpened = event("EXPLAIN_OPENED")();
/** The person closes the sheet. */
const explainClosed = event("EXPLAIN_CLOSED")();

export const explainMachine = machine("explain", {
  create: () =>
    Actor({
      inputs: [explainOpened, explainClosed],
      internal: [],
      outputs: [],
      states: [closed, open],
      initial: closed,
      context: {},
      setup: (m) => {
        m.state(closed)
          /** The sheet opens. */
          .on(explainOpened, { to: [open], handler: () => ({ state: open }) });
        m.state(open)
          /** The sheet goes. */
          .on(explainClosed, { to: [closed], handler: () => ({ state: closed }) });
      },
    }),
});

/** The one actor behind the Peers explanation sheet. */
export const explainActor = explainMachine.create();

export const explain = {
  open: () => explainActor.send(explainOpened.create()),
  close: () => explainActor.send(explainClosed.create()),
};

/** The sheet goes with the page under it, as on Back. Called once, at the start. */
export function closeExplainWithPage(): void {
  onPageChange(explain.close);
}
