import { type AddingComputer, type ComputerCode, ComputerError } from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import { gateway } from "../../gateway";
import { isAnswer } from "../../utils/is-answer";
import type { PhoneUnlock } from "../kid-mode-machine";

/**
 * The phone adds the person's own computer: it opens the link in the QR code the computer shows, or
 * pastes that link, and the person agrees. The backend brings the code to the computer, also after the
 * sheet is closed (docs/adr/0009-a-person-has-devices.md).
 */

/** How long the sheet looks for the computer before it says what to check; the same wait as joining an album. */
export const REACH_COMPUTER_MS = 30_000;

export interface AddComputerPort {
  add: (typeof gateway.computers)["add"];
  /** Asks for the phone's own unlock. A phone without one has none to give. */
  askPhone: () => Promise<PhoneUnlock>;
}

/** For a phone without a screen lock, and the drawing. */
const withoutLock: AddComputerPort = {
  add: (code) => gateway.computers.add(code),
  askPhone: () => Promise.resolve("noScreenLock"),
};

/** Why the computer was not added. "owned": this device is somebody's computer itself. */
export type NotAddedWhy = "tooOld" | "used" | "full" | "shutOut" | "failed" | "owned";

type Adding = { adding?: AddingComputer };

/**
 * `adding`: the computer the backend adds now, or added last and nobody has seen yet.
 * `asked`: the code the sheet is about. Here and not in the states: a new one in the same state has to be drawn.
 */
type AddComputerContext = Adding & { asked?: ComputerCode };

const nothingAdded: AddComputerContext = {};

/** No sheet is open. A computer can be on its way meanwhile; Settings › Your computers shows it. */
const noAddComputerSheet = state("noAddComputerSheet")();
/** The sheet says to point the phone's camera at the code, and has a box for the copied link. */
const enteringComputerCode = state("enteringComputerCode")();
/** The same, and what was pasted is not the link of a computer. */
const linkIsNoComputer = state("linkIsNoComputer")();
/** The sheet asks before the computer gets every album: a link can come from somebody else. */
const confirmingComputer = state("confirmingComputer")();
/** The person agreed. The phone asks for its unlock before the computer gets anything. */
const unlockingToAdd = state("unlockingToAdd")();
/** The phone looks for the computer. */
const reachingComputer = state("reachingComputer")();
/** The computer has not answered yet: it is off, or not connected. The phone goes on looking. */
const computerNotReached = state("computerNotReached")();
/** The computer is this person's and saves every album from now on. */
const computerIsAdded = state("computerIsAdded")();
/** The computer was not added. */
const computerNotAdded = state("computerNotAdded")<{ why: NotAddedWhy }>();

/** The person taps "Add a computer". */
export const openAddComputer = event("openAddComputer")();
/** The person pasted a link, or opened the one in the QR code. */
export const computerCodeRead = event("computerCodeRead")<{ code: ComputerCode }>();
/** What the person pasted holds no code of a computer. */
export const noComputerCodeRead = event("noComputerCodeRead")();
/** The person agrees that this computer saves all their albums, or taps Try again. */
export const agreeToComputer = event("agreeToComputer")();
/** The person closes the sheet. The phone goes on looking for the computer. */
export const closeAddComputer = event("closeAddComputer")();
/** The person stops adding the computer, in the sheet or in the list. */
export const stopAddingComputer = event("stopAddingComputer")();
/** The backend says how adding a computer goes. */
export const addingRead = event("addingRead")<Adding>();

/** The backend did not take the code. The sheet can be closed or have stopped waiting by then, and says so all the same. */
export const refusedAfterClose = event("refusedAfterClose")<{
  code: ComputerCode;
  why: NotAddedWhy;
}>();

/** The person unlocked the phone, or it has no lock. */
const phoneUnlocked = event("phoneUnlocked")();
/** The person did not unlock the phone, so nothing is added. */
const phoneNotUnlocked = event("phoneNotUnlocked")();
/** The backend took the code. */
const addingBegan = event("addingBegan")<Adding>();
/** The backend did not take the code. */
const addingRefused = event("addingRefused")<{ why: NotAddedWhy }>();
/** The computer did not answer in time. */
const waitedTooLong = event("waitedTooLong")();

/** Tells the app to stop looking for the computer, or that its answer was shown. */
export const forgetAdding = event("forgetAdding")();

function codeOf(adding: AddingComputer): ComputerCode {
  const { secret, computer, name } = adding;
  return { secret, computer, name };
}

/** What the sheet says once the computer answered; undefined while it has not. */
function answerOf(adding: AddingComputer | undefined) {
  if (adding === undefined || adding.state === "reaching") return undefined;
  return adding.state === "added"
    ? computerIsAdded
    : computerNotAdded.create({ why: adding.state });
}

/** What shows when no code is asked about: the answer nobody has seen, or no sheet. */
function restingOn(adding: AddingComputer | undefined) {
  const resting = answerOf(adding) ?? noAddComputerSheet;
  const isAnswer = adding !== undefined && adding.state !== "reaching";
  return { state: resting, context: { adding, ...(isAnswer ? { asked: codeOf(adding) } : {}) } };
}

/** The error of a code the backend did not take. */
interface Refusal {
  code: string;
}

export function whyRefused(error: Refusal): NotAddedWhy {
  return error.code === ComputerError.IS_OWNED ? "owned" : "failed";
}

interface BringOptions {
  port: AddComputerPort;
}

/** Gives the backend the code; what it says to that. */
function bring(code: ComputerCode, options: BringOptions) {
  return options.port.add(code).then(
    ([error, summary]) => {
      if (error === null) return addingBegan.create({ adding: summary.adding });
      // The backend can have taken it all the same, so nobody knows yet.
      if (!isAnswer(error)) return waitedTooLong.create();
      return addingRefused.create({ why: whyRefused(error) });
    },
    () => addingRefused.create({ why: "failed" }),
  );
}

export const addComputerMachine = machine("addComputer", {
  create: (options: { clock?: Clock; port?: AddComputerPort }) => {
    const { clock, port = withoutLock } = options;
    return Actor({
      clock,
      inputs: [
        openAddComputer,
        computerCodeRead,
        noComputerCodeRead,
        agreeToComputer,
        closeAddComputer,
        stopAddingComputer,
        addingRead,
        refusedAfterClose,
      ],
      internal: [phoneUnlocked, phoneNotUnlocked, addingBegan, addingRefused, waitedTooLong],
      outputs: [forgetAdding],
      states: [
        noAddComputerSheet,
        enteringComputerCode,
        linkIsNoComputer,
        confirmingComputer,
        unlockingToAdd,
        reachingComputer,
        computerNotReached,
        computerIsAdded,
        computerNotAdded,
      ],
      initial: noAddComputerSheet,
      context: nothingAdded,
      setup: (m) => {
        const answers = [computerIsAdded, computerNotAdded];
        const looking = [reachingComputer, computerNotReached];
        const entering = [enteringComputerCode, linkIsNoComputer];

        m.state(noAddComputerSheet)
          /** The sheet opens. While the phone looks for a computer, it shows that one. */
          .on(openAddComputer, {
            to: [enteringComputerCode, reachingComputer],
            handler: (_e, { context }) => {
              const { adding } = context.get();
              if (adding?.state !== "reaching") return { state: enteringComputerCode };
              context.set({ adding, asked: codeOf(adding) });
              return { state: reachingComputer };
            },
          })
          /** The computer answered while no sheet was open: the answer shows. */
          .on(addingRead, {
            to: [noAddComputerSheet, ...answers],
            handler: (e, { context }) => {
              const next = restingOn(e.payload.adding);
              context.set(next.context);
              return { state: next.state };
            },
          })
          /** Stopped in the list. */
          .on(stopAddingComputer, {
            handler: (_e, { context }) => {
              context.set({});
              return { emit: [forgetAdding.create()] };
            },
          });

        for (const from of [
          noAddComputerSheet,
          ...entering,
          confirmingComputer,
          unlockingToAdd,
          ...looking,
          ...answers,
        ]) {
          m.state(from)
            /** A code came in: the sheet asks first, whoever the link is from. */
            .on(computerCodeRead, {
              to: [confirmingComputer],
              handler: (e, { context }) => {
                context.set({ ...context.get(), asked: e.payload.code });
                return { state: confirmingComputer };
              },
            });
        }

        m.state(enteringComputerCode)
          /** What was pasted is not the link a computer shows. */
          .on(noComputerCodeRead, {
            to: [linkIsNoComputer],
            handler: () => ({ state: linkIsNoComputer }),
          });

        for (const from of [...entering, confirmingComputer, unlockingToAdd]) {
          m.state(from)
            /** What is on screen stays; how the last computer went shows once it is closed. */
            .on(addingRead, {
              handler: (e, { context }) => {
                context.set({ ...context.get(), ...e.payload });
                return {};
              },
            })
            /** Nothing is added. */
            .on(closeAddComputer, {
              to: [noAddComputerSheet, ...answers],
              handler: (_e, { context }) => {
                const next = restingOn(context.get().adding);
                context.set(next.context);
                return { state: next.state };
              },
            });
        }

        for (const from of [confirmingComputer, computerNotAdded]) {
          m.state(from)
            /** The phone asks for its unlock first. */
            .on(agreeToComputer, {
              to: [unlockingToAdd],
              handler: () => ({ state: unlockingToAdd }),
            });
        }

        m.state(unlockingToAdd)
          /** Whoever has this phone unlocked in their hand could else give every album to a computer of their own. */
          .effect({
            name: "unlockingToAdd",
            sends: [phoneUnlocked, phoneNotUnlocked],
            fn: async ({ signal, emit }) => {
              const answer = await port.askPhone().catch(() => "notUnlocked" as const);
              if (signal.aborted) return;
              emit(answer === "notUnlocked" ? phoneNotUnlocked.create() : phoneUnlocked.create());
            },
          })
          /** The phone looks for the computer. A code it looked for before is left. */
          .on(phoneUnlocked, {
            to: [reachingComputer],
            handler: (_e, { context }) => {
              context.set({ asked: context.get().asked });
              return { state: reachingComputer };
            },
          })
          /** Nothing is added: back to the question. */
          .on(phoneNotUnlocked, {
            to: [confirmingComputer],
            handler: () => ({ state: confirmingComputer }),
          });

        m.state(reachingComputer)
          /** The backend brings the code to the computer, and goes on until the code ran out. */
          .effect({
            name: "bringingCode",
            sends: [addingBegan, addingRefused, waitedTooLong],
            fn: async ({ signal, emit, context }) => {
              const { adding, asked } = context.get();
              // It looks for this one already: the sheet was opened again.
              if (asked === undefined || adding?.secret === asked.secret) return;
              const answer = await bring(asked, { port });
              if (!signal.aborted) emit(answer);
            },
          })
          /** The computer can have answered by now. */
          .on(addingBegan, {
            to: answers,
            handler: (e, { context }) => {
              const { asked } = context.get();
              if (e.payload.adding?.secret !== asked?.secret) return {};
              context.set({ ...e.payload, asked });
              const answer = answerOf(e.payload.adding);
              return answer === undefined ? {} : { state: answer };
            },
          })
          /** The backend did not take the code. */
          .on(addingRefused, {
            to: [computerNotAdded],
            handler: (e) => ({ state: computerNotAdded.create(e.payload) }),
          })
          /** No answer yet: the sheet says what to check. */
          .on(waitedTooLong, {
            to: [computerNotReached],
            handler: () => ({ state: computerNotReached }),
          })
          /** Gives the computer 30 seconds to answer. */
          .effect({
            name: "waitForComputer",
            sends: [waitedTooLong],
            fn: (input) =>
              withTimeout(REACH_COMPUTER_MS, { input, event: () => waitedTooLong.create() }),
          });

        for (const from of [noAddComputerSheet, computerNotReached]) {
          m.state(from)
            /** The code this phone went on with was not taken. One that was stopped is no longer asked about. */
            .on(refusedAfterClose, {
              to: [computerNotAdded],
              handler: (e, { context }) => {
                const { code, why } = e.payload;
                if (context.get().asked?.secret !== code.secret) return {};
                return { state: computerNotAdded.create({ why }) };
              },
            });
        }

        for (const from of looking) {
          m.state(from)
            /** The computer answered, also when it is late. An answer about an earlier code changes nothing. */
            .on(addingRead, {
              to: answers,
              handler: (e, { context }) => {
                const { adding } = e.payload;
                const { asked } = context.get();
                if (adding?.secret !== asked?.secret) return {};
                context.set({ adding, asked });
                const answer = answerOf(adding);
                return answer === undefined ? {} : { state: answer };
              },
            })
            /** The sheet closes and the phone goes on looking. */
            .on(closeAddComputer, {
              to: [noAddComputerSheet],
              handler: () => ({ state: noAddComputerSheet }),
            })
            /** The person gives up, and the code is forgotten. */
            .on(stopAddingComputer, {
              to: [noAddComputerSheet],
              handler: (_e, { context }) => {
                context.set({});
                return { state: noAddComputerSheet, emit: [forgetAdding.create()] };
              },
            });
        }

        for (const from of answers) {
          m.state(from)
            /** The answer was seen. */
            .on(closeAddComputer, {
              to: [noAddComputerSheet],
              handler: (_e, { context }) => {
                context.set({});
                return { state: noAddComputerSheet, emit: [forgetAdding.create()] };
              },
            });
        }
      },
    });
  },
});
