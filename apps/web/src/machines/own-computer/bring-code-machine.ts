import {
  type AddingState,
  type BringingState,
  type ComputerCode,
  ComputerError,
  NewPhoneError,
} from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import { gateway } from "../../gateway";
import { isAnswer } from "../../utils/is-answer";
import { askBackend, type Reply } from "../actor-utils";
import type { PhoneUnlock } from "../kid-mode-machine";

/**
 * The phone brings the code a computer shows back to that computer: it opens the link in the QR code, or
 * pastes that link, and the person agrees. One code adds the computer to the person
 * (docs/adr/0009-a-person-has-devices.md), the other gives a new phone the albums of the lost one
 * (docs/adr/0011-a-lost-phone.md). The backend goes on also after the sheet is closed.
 */

/** How long the sheet looks for the computer before it says what to check; the same wait as joining an album. */
export const REACH_COMPUTER_MS = 30_000;

/** How far the backend is with a code. `person`: whose albums came back, once they did. */
type Attempt = ComputerCode & {
  state: AddingState | BringingState;
  person?: string;
  /** This phone is connected to the computer. */
  isFound?: true;
};

type Attempted = { attempt?: Attempt };

export interface BringCodePort {
  /** Gives the backend the code. */
  bring: (code: ComputerCode) => Promise<Reply<Attempted>>;
  /** Asks for the phone's own unlock. A phone without one has none to give, and a new phone nothing to guard. */
  askPhone: () => Promise<PhoneUnlock>;
}

/** Adds a computer, on a phone without a screen lock. The drawing runs this one. */
export const addsComputer: BringCodePort = {
  async bring(code) {
    const [error, summary] = await gateway.computers.add(code);
    return error ? [error, undefined] : [undefined, { attempt: summary.adding }];
  },
  askPhone: () => Promise.resolve("noScreenLock"),
};

/**
 * Why the code did nothing. "owned": this device is somebody's computer itself. "notNew": this phone has
 * albums or a computer of its own.
 */
export type RefusedWhy = Exclude<Attempt["state"], "reaching" | "added" | "came"> | "owned";

/**
 * `attempt`: what the backend does now, or did last and nobody has seen yet.
 * `asked`: the code the sheet is about. Here and not in the states: a new one in the same state has to be drawn.
 */
type BringCodeContext = Attempted & { asked?: ComputerCode };

const nothingAsked: BringCodeContext = {};

/** No sheet is open. The code can be on its way meanwhile. */
const noCodeSheet = state("noCodeSheet")();
/** The sheet says to point the phone's camera at the code, and has a box for the copied link. */
const enteringCode = state("enteringCode")();
/** The same, and what was pasted is not the link this sheet is for. */
const linkIsWrong = state("linkIsWrong")();
/** The sheet asks first: a link can come from somebody else. */
const confirmingComputer = state("confirmingComputer")();
/** The person agreed. A phone that adds a computer asks for its unlock before the computer gets anything. */
const unlockingPhone = state("unlockingPhone")();
/** The phone looks for the computer. */
const reachingComputer = state("reachingComputer")();
/** The computer has not answered yet: it is off, or not connected. The phone goes on looking. */
const computerNotReached = state("computerNotReached")();
/** The computer saves every album from now on, or gives this phone every album to look at. */
const codeWorked = state("codeWorked")();
/** The code did nothing. */
const codeRefused = state("codeRefused")<{ why: RefusedWhy }>();

/** The person taps "Add a computer", or "I had Justus before". */
export const openCodeSheet = event("openCodeSheet")();
/** The person pasted a link, or opened the one in the QR code. */
export const codeRead = event("codeRead")<{
  code: ComputerCode;
  /** The code is for a new phone, and this one has albums or a computer. */
  isInUse?: boolean;
}>();
/** What the person pasted holds no code for this sheet. */
export const wrongLinkRead = event("wrongLinkRead")();
/** The person agrees to what the code does, or taps Try again. */
export const agreeToCode = event("agreeToCode")();
/** The person closes the sheet. The phone goes on looking for the computer. */
export const closeCodeSheet = event("closeCodeSheet")();
/** The person stops looking for the computer, in the sheet or in the list. */
export const stopLooking = event("stopLooking")();
/** The backend says how far it is. */
export const attemptRead = event("attemptRead")<Attempted>();
/** The backend did not take the code. The sheet can be closed or have stopped waiting by then, and says so all the same. */
export const refusalRead = event("refusalRead")<{ code: ComputerCode; why: RefusedWhy }>();

/** The person unlocked the phone, or it has no lock. */
const phoneUnlocked = event("phoneUnlocked")();
/** The person did not unlock the phone, so nothing is asked for. */
const phoneNotUnlocked = event("phoneNotUnlocked")();
/** The backend took the code. */
const codeTaken = event("codeTaken")<Attempted>();
/** The backend did not take the code. */
const codeNotTaken = event("codeNotTaken")<{ why: RefusedWhy }>();
/** The computer did not answer in time, or the backend was too slow to say that it looks. */
const waitedTooLong = event("waitedTooLong")();

/** Tells the app to stop looking for the computer, or that its answer was shown. */
export const forgetCode = event("forgetCode")();
/** Tells the app that the person saw their albums come back: it shows them. `person`: the name they had there. */
export const showAlbums = event("showAlbums")<{ person: string }>();

/** The code alone: how it went says nothing about the next try. */
function codeIn(attempt: Attempt): ComputerCode {
  const { secret, computer, name } = attempt;
  return { secret, computer, name };
}

/** What the sheet says once the computer answered; undefined while it has not. */
function answerOf(attempt: Attempt | undefined) {
  if (attempt === undefined || attempt.state === "reaching") return undefined;
  const { state: why } = attempt;
  return why === "added" || why === "came" ? codeWorked : codeRefused.create({ why });
}

/** What shows when no code is asked about: the answer nobody has seen, or no sheet. */
function restingOn(attempt: Attempt | undefined) {
  const answer = answerOf(attempt);
  const isAnswered = attempt !== undefined && answer !== undefined;
  return {
    state: answer ?? noCodeSheet,
    context: { attempt, ...(isAnswered ? { asked: codeIn(attempt) } : {}) },
  };
}

interface Hearing {
  context: { get(): BringCodeContext; set(next: BringCodeContext): void };
}

/** While the phone looks: the computer answered, or not yet. What is said about an earlier code changes nothing. */
function hear(said: { payload: Attempted }, options: Hearing) {
  const { context } = options;
  const { attempt } = said.payload;
  const { asked } = context.get();
  if (attempt?.secret !== asked?.secret) return {};
  context.set({ attempt, asked });
  const answer = answerOf(attempt);
  return answer === undefined ? {} : { state: answer };
}

/** Why the backend did not take a code, by the code of its error. */
export function whyRefused(error: string | undefined): RefusedWhy {
  if (error === ComputerError.IS_OWNED) return "owned";
  return error === NewPhoneError.NOT_NEW ? "notNew" : "failed";
}

export const bringCodeMachine = machine("bringCode", {
  create: (options: { clock?: Clock; port?: BringCodePort }) => {
    const { clock, port = addsComputer } = options;
    return Actor({
      clock,
      inputs: [
        openCodeSheet,
        codeRead,
        wrongLinkRead,
        agreeToCode,
        closeCodeSheet,
        stopLooking,
        attemptRead,
        refusalRead,
      ],
      internal: [phoneUnlocked, phoneNotUnlocked, codeTaken, codeNotTaken, waitedTooLong],
      outputs: [forgetCode, showAlbums],
      states: [
        noCodeSheet,
        enteringCode,
        linkIsWrong,
        confirmingComputer,
        unlockingPhone,
        reachingComputer,
        computerNotReached,
        codeWorked,
        codeRefused,
      ],
      initial: noCodeSheet,
      context: nothingAsked,
      setup: (m) => {
        const answers = [codeWorked, codeRefused];
        const looking = [reachingComputer, computerNotReached];
        const asking = [enteringCode, linkIsWrong, confirmingComputer, unlockingPhone];

        m.state(noCodeSheet)
          /** The sheet opens. While the phone looks for a computer, it shows that one. */
          .on(openCodeSheet, {
            to: [enteringCode, reachingComputer],
            handler: (_e, { context }) => {
              const { attempt } = context.get();
              if (attempt?.state !== "reaching") return { state: enteringCode };
              context.set({ attempt, asked: codeIn(attempt) });
              return { state: reachingComputer };
            },
          })
          /** The computer answered while no sheet was open: the answer shows. */
          .on(attemptRead, {
            to: [noCodeSheet, ...answers],
            handler: (e, { context }) => {
              const next = restingOn(e.payload.attempt);
              context.set(next.context);
              return { state: next.state };
            },
          });

        for (const from of [noCodeSheet, ...asking, ...looking, ...answers]) {
          m.state(from)
            /** A code came in: the sheet asks first, whoever the link is from. A phone in use hears at once that it can't. */
            .on(codeRead, {
              to: [confirmingComputer, codeRefused],
              handler: (e, { context }) => {
                const { code, isInUse } = e.payload;
                const { attempt } = context.get();
                // Albums that came back are shown first.
                if (from === codeWorked && attempt?.state === "came") return {};
                context.set({ attempt, asked: code });
                if (isInUse) return { state: codeRefused.create({ why: "notNew" }) };
                return { state: confirmingComputer };
              },
            });
        }

        m.state(enteringCode)
          /** What was pasted is not the link this sheet is for. */
          .on(wrongLinkRead, { to: [linkIsWrong], handler: () => ({ state: linkIsWrong }) });

        for (const from of asking) {
          m.state(from)
            /** What is on screen stays; how the last code went shows once it is closed. */
            .on(attemptRead, {
              handler: (e, { context }) => {
                context.set({ ...context.get(), ...e.payload });
                return {};
              },
            })
            /** Nothing is asked for. */
            .on(closeCodeSheet, {
              to: [noCodeSheet, ...answers],
              handler: (_e, { context }) => {
                const next = restingOn(context.get().attempt);
                context.set(next.context);
                return { state: next.state };
              },
            });
        }

        for (const from of [confirmingComputer, codeRefused]) {
          m.state(from)
            /** The phone asks for its unlock first. */
            .on(agreeToCode, {
              to: [unlockingPhone],
              handler: () => ({ state: unlockingPhone }),
            });
        }

        m.state(unlockingPhone)
          /** Whoever has this phone unlocked in their hand could else give every album to a computer of their own. */
          .effect({
            name: "unlockingPhone",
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
          /** Nothing is asked for: back to the question. */
          .on(phoneNotUnlocked, {
            to: [confirmingComputer],
            handler: () => ({ state: confirmingComputer }),
          });

        m.state(reachingComputer)
          /** The backend brings the code to the computer, and goes on until the code ran out. */
          .effect({
            name: "bringingCode",
            sends: [codeTaken, codeNotTaken, waitedTooLong],
            fn: async (input) => {
              const { attempt, asked } = input.context.get();
              // It looks for this one already: the sheet was opened again.
              if (asked === undefined || attempt?.secret === asked.secret) return;
              await askBackend(input, {
                ask: () => port.bring(asked),
                done: (attempted) => codeTaken.create(attempted),
                failed({ code }) {
                  // The backend can have taken it all the same, so nobody knows yet.
                  if (!isAnswer({ code })) return waitedTooLong.create();
                  return codeNotTaken.create({ why: whyRefused(code) });
                },
              });
            },
          })
          /** The computer can have answered by now. */
          .on(codeTaken, { to: answers, handler: hear })
          /** The sheet says why. */
          .on(codeNotTaken, {
            to: [codeRefused],
            handler: (e) => ({ state: codeRefused.create(e.payload) }),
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

        for (const from of [noCodeSheet, computerNotReached]) {
          m.state(from)
            /** The code this phone went on with was not taken. One that was stopped is no longer asked about. */
            .on(refusalRead, {
              to: [codeRefused],
              handler: (e, { context }) => {
                const { code, why } = e.payload;
                if (context.get().asked?.secret !== code.secret) return {};
                return { state: codeRefused.create({ why }) };
              },
            });
        }

        for (const from of [noCodeSheet, ...looking]) {
          m.state(from)
            /** The person gives up, and the code is forgotten. */
            .on(stopLooking, {
              to: [noCodeSheet],
              handler: (_e, { context }) => {
                context.set({});
                return { state: noCodeSheet, emit: [forgetCode.create()] };
              },
            });
        }

        for (const from of looking) {
          m.state(from)
            /** The computer answered, also when it is late. */
            .on(attemptRead, { to: answers, handler: hear })
            /** The sheet closes and the phone goes on looking. */
            .on(closeCodeSheet, { to: [noCodeSheet], handler: () => ({ state: noCodeSheet }) });
        }

        for (const from of answers) {
          m.state(from)
            /** The answer was seen. Albums that came back show now. */
            .on(closeCodeSheet, {
              to: [noCodeSheet],
              handler: (_e, { context }) => {
                const { attempt } = context.get();
                context.set({});
                const isBack = from === codeWorked && attempt?.state === "came";
                const shown = isBack ? [showAlbums.create({ person: attempt.person ?? "" })] : [];
                return { state: noCodeSheet, emit: [forgetCode.create(), ...shown] };
              },
            });
        }
      },
    });
  },
});
