import { Actor, type Clock, event, machine, type Snapshot, state } from "@mantaq/core";
import { runInvoke } from "./actor-utils";

/**
 * Kid mode: a parent turns it on in Settings and hands over the phone. A small child can then look
 * at photos and videos and change nothing. The same switch turns it off, behind the phone's own
 * unlock, or behind a hold and slide on a phone without one.
 */

/** What came of asking for the phone's own unlock. */
export type PhoneUnlock = "unlocked" | "notUnlocked" | "noScreenLock";

export interface KidModePort {
  /** Keeps Kid mode on for the next start of the app too. */
  saveOn: () => Promise<[unknown, unknown]>;
  /** Shows the phone's own unlock: fingerprint, face or PIN. */
  askPhone: () => Promise<PhoneUnlock>;
}

export interface KidModeOptions {
  clock: Clock;
  port?: KidModePort;
  /** Kid mode was still on when the app last closed. */
  isOnAtStart?: boolean;
}

/** No phone behind it, as on the pages that draw the machine: saving works, and there is no screen lock. */
const NO_PHONE: KidModePort = {
  saveOn: async () => [undefined, {}],
  askPhone: async () => "noScreenLock",
};

interface Pause {
  ms: number;
}

const FIRST_PAUSE_MS = 5_000;
const LONGEST_PAUSE_MS = 60_000;

/**
 * How long the switch waits after this many closed or failed unlocks in a row. A child who keeps
 * tapping it would else use up the tries the phone gives before it locks its fingerprint reader.
 */
export function pauseAfter(tries: number): number {
  return Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** (tries - 1));
}

/** The whole app works. */
const kidModeOff = state("kidModeOff")();
/** The choice is being kept on the phone, so closing the app does not end Kid mode. */
const savingKidMode = state("savingKidMode")();
/** Only looking works. The switch in Settings shows On. */
const kidModeOn = state("kidModeOn")();
/** The phone's own unlock is on screen, over Justus. */
const askingPhoneToUnlock = state("askingPhoneToUnlock")();
/** The unlock was closed or failed. Taps on the switch do nothing for a moment. */
const pausingBeforeNextTry = state("pausingBeforeNextTry")<Pause>();
/** The phone has no screen lock: a handle to hold and slide shows under the switch. */
const showingSlideToTurnOff = state("showingSlideToTurnOff")();

/** The switch was tapped while Kid mode was off. */
export const turnOnTapped = event("TURN_ON_TAPPED")();
/** The switch was tapped while Kid mode was on. */
export const turnOffTapped = event("TURN_OFF_TAPPED")();
/** The handle was held, then slid to the end. */
export const slidToTheEnd = event("SLID_TO_THE_END")();
/** The phone's saved choices came in late, and Kid mode was on. */
export const foundOn = event("FOUND_ON")();

/** The choice is kept. */
const choiceSaved = event("CHOICE_SAVED")();
/** The choice could not be kept. */
const choiceNotSaved = event("CHOICE_NOT_SAVED")();
/** The parent unlocked with the phone's own unlock. */
const phoneUnlocked = event("PHONE_UNLOCKED")();
/** The unlock was closed, failed or never answered. */
const phoneNotUnlocked = event("PHONE_NOT_UNLOCKED")();
/** The phone has no screen lock, or could not show its unlock. */
const noScreenLockFound = event("NO_SCREEN_LOCK_FOUND")();
/** The pause is over. */
const pauseEnded = event("PAUSE_ENDED")();

const PHONE_ANSWERS = {
  unlocked: phoneUnlocked,
  notUnlocked: phoneNotUnlocked,
  noScreenLock: noScreenLockFound,
} as const satisfies Record<PhoneUnlock, unknown>;

/** Kid mode did not go on; the person is told. */
export const kidModeNotTurnedOn = event("KID_MODE_NOT_TURNED_ON")();
/** Kid mode ended: what waited for it can show now. */
export const kidModeTurnedOff = event("KID_MODE_TURNED_OFF")();

export interface KidModeContext {
  /** Closed or failed unlocks in a row. */
  tries: number;
}

export const kidModeMachine = machine("kidMode", {
  create: (options: KidModeOptions) => {
    const { clock, port = NO_PHONE, isOnAtStart = false } = options;
    return Actor({
      inputs: [turnOnTapped, turnOffTapped, slidToTheEnd, foundOn],
      internal: [
        choiceSaved,
        choiceNotSaved,
        phoneUnlocked,
        phoneNotUnlocked,
        noScreenLockFound,
        pauseEnded,
      ],
      outputs: [kidModeNotTurnedOn, kidModeTurnedOff],
      states: [
        kidModeOff,
        savingKidMode,
        kidModeOn,
        askingPhoneToUnlock,
        pausingBeforeNextTry,
        showingSlideToTurnOff,
      ],
      initial: isOnAtStart ? kidModeOn : kidModeOff,
      clock,
      context: { tries: 0 } as KidModeContext,
      setup: (m) => {
        m.state(kidModeOff)
          /** The choice is kept before Kid mode counts as on. */
          .on(turnOnTapped, { to: [savingKidMode], handler: () => ({ state: savingKidMode }) })
          /** The app started before the phone's choices were read; Kid mode goes on after all. */
          .on(foundOn, { to: [kidModeOn], handler: () => ({ state: kidModeOn }) });

        m.state(savingKidMode)
          /** Writes the choice to the phone. */
          .effect({
            name: "saveKidMode",
            sends: [choiceSaved, choiceNotSaved],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                port.saveOn,
                () => emit(choiceSaved.create()),
                () => emit(choiceNotSaved.create()),
              ),
          })
          /** From here on nothing can be changed. */
          .on(choiceSaved, { to: [kidModeOn], handler: () => ({ state: kidModeOn }) })
          /** A Kid mode that ends when the app closes would not be safe, so it stays off. */
          .on(choiceNotSaved, {
            to: [kidModeOff],
            handler: () => ({ state: kidModeOff, emit: [kidModeNotTurnedOn.create()] }),
          });

        m.state(kidModeOn)
          /** The phone is asked who this is. */
          .on(turnOffTapped, {
            to: [askingPhoneToUnlock],
            handler: () => ({ state: askingPhoneToUnlock }),
          });

        m.state(askingPhoneToUnlock)
          /** Shows the unlock once; further taps on the switch do nothing until it is gone. */
          .effect({
            name: "askPhone",
            sends: [phoneUnlocked, phoneNotUnlocked, noScreenLockFound],
            fn: async ({ signal, emit }) => {
              const answer = await port.askPhone();
              if (signal.aborted) return;
              emit(PHONE_ANSWERS[answer].create());
            },
          })
          /** It is the parent: the whole app works again. */
          .on(phoneUnlocked, {
            to: [kidModeOff],
            handler: (_e, { context }) => {
              context.set({ tries: 0 });
              return { state: kidModeOff, emit: [kidModeTurnedOff.create()] };
            },
          })
          /** Kid mode stays on, and each closed or failed unlock makes the next wait longer. */
          .on(phoneNotUnlocked, {
            to: [pausingBeforeNextTry],
            handler: (_e, { context }) => {
              const tries = context.get().tries + 1;
              context.set({ tries });
              return { state: pausingBeforeNextTry.create({ ms: pauseAfter(tries) }) };
            },
          })
          /** Nothing to unlock with: the handle shows. */
          .on(noScreenLockFound, {
            to: [showingSlideToTurnOff],
            handler: () => ({ state: showingSlideToTurnOff }),
          });

        m.state(pausingBeforeNextTry)
          /** Waits the pause out. */
          .effect({
            name: "pause",
            sends: [pauseEnded],
            fn: ({ signal, emit, state: current }) => {
              clock.setTimeout(current.payload.ms, { cb: () => emit(pauseEnded.create()), signal });
            },
          })
          /** The switch asks again when tapped. */
          .on(pauseEnded, { to: [kidModeOn], handler: () => ({ state: kidModeOn }) });

        m.state(showingSlideToTurnOff)
          /** Held and slid all the way: the whole app works again. */
          .on(slidToTheEnd, {
            to: [kidModeOff],
            handler: () => ({ state: kidModeOff, emit: [kidModeTurnedOff.create()] }),
          });
      },
    });
  },
});

export type KidModeActor = ReturnType<typeof kidModeMachine.create>;

/** Whether only looking works. A machine that broke counts as on, so a fault never opens the app to a child. */
export function isKidModeOn(snapshot: Snapshot<unknown>): boolean {
  const [name] = snapshot.path;
  return name !== "kidModeOff" && name !== "savingKidMode";
}
