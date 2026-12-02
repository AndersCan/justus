import { Actor, event, state, machine } from "@mantaq/core";
import type { LockStatus } from "@justus/core";

/** The Android App lock switch: what the host reports, and whether a change is being saved. */

type AppLockContext = { status: LockStatus | undefined };

/** The host reported the lock status; `undefined` hides the card. */
const statusRead = event("STATUS_READ")<{ status: LockStatus | undefined }>();
/** The switch was tapped and the host is being asked. */
const saveStarted = event("SAVE_STARTED")();
/** The host answered; `status` is what the card shows now. */
const saveEnded = event("SAVE_ENDED")<{ status: LockStatus | undefined }>();

/** The switch can be tapped. */
const showingLockSwitch = state("showingLockSwitch")();
/** The host is being asked; the switch is disabled. */
const savingLockChoice = state("savingLockChoice")();

export const appLockMachine = machine("appLock", {
  create: () => {
    return Actor({
      inputs: [statusRead, saveStarted, saveEnded],
      internal: [],
      outputs: [],
      states: [showingLockSwitch, savingLockChoice],
      initial: showingLockSwitch,
      context: { status: undefined } as AppLockContext,
      setup: (m) => {
        m.any()
          /** A fresh status from the host replaces what the card shows, in any state. */
          .on(statusRead, {
            handler: (e, opts) => {
              opts.context.set({ status: e.payload.status });
              return {};
            },
          });
        m.state(showingLockSwitch)
          /** The switch is disabled while the host is asked. */
          .on(saveStarted, {
            to: [savingLockChoice],
            handler: () => ({ state: savingLockChoice }),
          });
        m.state(savingLockChoice)
          /** The host answered: the switch is usable again. */
          .on(saveEnded, {
            to: [showingLockSwitch],
            handler: (e, opts) => {
              opts.context.set({ status: e.payload.status });
              return { state: showingLockSwitch };
            },
          });
      },
    });
  },
});

export const appLockActor = appLockMachine.create();

export const appLockEvents = { statusRead, saveStarted, saveEnded };
