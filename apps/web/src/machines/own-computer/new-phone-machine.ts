import { type BringingBack, type ComputerCode, NewPhoneError } from "@justus/core";
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import { gateway } from "../../gateway";
import { isAnswer } from "../../utils/is-answer";

/**
 * The person lost their phone: a new one gets their albums back from their own computer. It opens the
 * link in the QR code the computer shows, or pastes that link, and the person agrees. The backend brings
 * the code to the computer, also after the sheet is closed (docs/adr/0011-a-lost-phone.md).
 */

/** How long the sheet looks for the computer before it says what to check; the same wait as joining an album. */
export const REACH_OWN_COMPUTER_MS = 30_000;

export type NewPhonePort = Pick<typeof gateway.newPhone, "bring">;

/** Why the albums did not come. "notNew": this phone has albums or a computer of its own. */
export type NotBackWhy = "tooOld" | "used" | "notNew" | "failed";

type Bringing = { bringing?: BringingBack };

/**
 * `bringing`: how bringing the albums back goes, or went last while nobody has seen it yet.
 * `asked`: the code the sheet is about. Here and not in the states: a new one in the same state has to be drawn.
 */
type NewPhoneContext = Bringing & { asked?: ComputerCode };

const nothingBrought: NewPhoneContext = {};

/** No sheet is open. The albums can be on their way meanwhile. */
const noNewPhoneSheet = state("noNewPhoneSheet")();
/** The sheet says to point the phone's camera at the code on the computer, and has a box for the copied link. */
const enteringNewPhoneCode = state("enteringNewPhoneCode")();
/** The same, and what was pasted is not the link a computer shows for a new phone. */
const linkIsNotForNewPhone = state("linkIsNotForNewPhone")();
/** The sheet asks first: a link can come from somebody else. */
const confirmingNewPhone = state("confirmingNewPhone")();
/** The phone looks for the computer. */
const reachingOwnComputer = state("reachingOwnComputer")();
/** The computer has not answered yet: it is off, or not connected. The phone goes on looking. */
const ownComputerNotReached = state("ownComputerNotReached")();
/** The computer gives this phone every album, to look at. The old phone can still say no. */
const albumsAreBack = state("albumsAreBack")();
/** The albums did not come. */
const albumsNotBack = state("albumsNotBack")<{ why: NotBackWhy }>();

/** The person taps "I had Justus before". */
export const openNewPhone = event("openNewPhone")();
/** The person pasted a link, or opened the one in the QR code. */
export const newPhoneCodeRead = event("newPhoneCodeRead")<{
  code: ComputerCode;
  /** This phone has albums or a computer, so it is not new. Left out while that is not known. */
  isInUse?: boolean;
}>();
/** What the person pasted holds no code for a new phone. */
export const noNewPhoneCodeRead = event("noNewPhoneCodeRead")();
/** The person agrees that this phone gets the albums of that computer, or taps Try again. */
export const agreeToNewPhone = event("agreeToNewPhone")();
/** The person closes the sheet. The phone goes on looking for the computer. */
export const closeNewPhone = event("closeNewPhone")();
/** The person stops looking for the computer. */
export const stopBringing = event("stopBringing")();
/** The backend says how bringing the albums back goes. */
export const bringingRead = event("bringingRead")<Bringing>();

/** The backend did not take the code. The sheet can be closed or have stopped waiting by then, and says so all the same. */
export const notBroughtAfterClose = event("notBroughtAfterClose")<{
  code: ComputerCode;
  why: NotBackWhy;
}>();

/** The backend took the code. */
const bringingBegan = event("bringingBegan")<Bringing>();
/** The backend did not take the code. */
const bringingRefused = event("bringingRefused")<{ why: NotBackWhy }>();
/** The computer did not answer in time. */
const waitedForComputer = event("waitedForComputer")();

/** Tells the app to stop looking for the computer, or that its answer was shown. */
export const forgetBringing = event("forgetBringing")();
/** Tells the app that the person saw their albums come back: it shows them. `person`: the name they had there. */
export const showAlbums = event("showAlbums")<{ person: string }>();

function codeOf(bringing: BringingBack): ComputerCode {
  const { secret, computer, name } = bringing;
  return { secret, computer, name };
}

/** What the sheet says once the computer answered; undefined while it has not. */
function answerOf(bringing: BringingBack | undefined) {
  if (bringing === undefined || bringing.state === "reaching") return undefined;
  return bringing.state === "came" ? albumsAreBack : albumsNotBack.create({ why: bringing.state });
}

/** What shows when no code is asked about: the answer nobody has seen, or no sheet. */
function restingOn(bringing: BringingBack | undefined) {
  const answer = answerOf(bringing);
  const isAnswered = bringing !== undefined && answer !== undefined;
  return {
    state: answer ?? noNewPhoneSheet,
    context: { bringing, ...(isAnswered ? { asked: codeOf(bringing) } : {}) },
  };
}

/** The error of a code the backend did not take. */
interface Refusal {
  code: string;
}

export function whyNotBrought(error: Refusal): NotBackWhy {
  return error.code === NewPhoneError.NOT_NEW ? "notNew" : "failed";
}

interface BringOptions {
  port: NewPhonePort;
}

/** Gives the backend the code; what it says to that. */
function bring(code: ComputerCode, options: BringOptions) {
  return options.port.bring(code).then(
    ([error, summary]) => {
      if (error === null) return bringingBegan.create({ bringing: summary.bringing });
      // The backend can have taken it all the same, so nobody knows yet.
      if (!isAnswer(error)) return waitedForComputer.create();
      return bringingRefused.create({ why: whyNotBrought(error) });
    },
    () => bringingRefused.create({ why: "failed" }),
  );
}

export const newPhoneMachine = machine("newPhone", {
  create: (options: { clock?: Clock; port?: NewPhonePort }) => {
    const { clock, port = gateway.newPhone } = options;
    return Actor({
      clock,
      inputs: [
        openNewPhone,
        newPhoneCodeRead,
        noNewPhoneCodeRead,
        agreeToNewPhone,
        closeNewPhone,
        stopBringing,
        bringingRead,
        notBroughtAfterClose,
      ],
      internal: [bringingBegan, bringingRefused, waitedForComputer],
      outputs: [forgetBringing, showAlbums],
      states: [
        noNewPhoneSheet,
        enteringNewPhoneCode,
        linkIsNotForNewPhone,
        confirmingNewPhone,
        reachingOwnComputer,
        ownComputerNotReached,
        albumsAreBack,
        albumsNotBack,
      ],
      initial: noNewPhoneSheet,
      context: nothingBrought,
      setup: (m) => {
        const answers = [albumsAreBack, albumsNotBack];
        const looking = [reachingOwnComputer, ownComputerNotReached];
        const entering = [enteringNewPhoneCode, linkIsNotForNewPhone];

        m.state(noNewPhoneSheet)
          /** The sheet opens. While the phone looks for a computer, it shows that one. */
          .on(openNewPhone, {
            to: [enteringNewPhoneCode, reachingOwnComputer],
            handler: (_e, { context }) => {
              const { bringing } = context.get();
              if (bringing?.state !== "reaching") return { state: enteringNewPhoneCode };
              context.set({ bringing, asked: codeOf(bringing) });
              return { state: reachingOwnComputer };
            },
          })
          /** The computer answered while no sheet was open: the answer shows. */
          .on(bringingRead, {
            to: [noNewPhoneSheet, ...answers],
            handler: (e, { context }) => {
              const next = restingOn(e.payload.bringing);
              context.set(next.context);
              return { state: next.state };
            },
          });

        for (const from of [
          noNewPhoneSheet,
          ...entering,
          confirmingNewPhone,
          ...looking,
          albumsNotBack,
        ]) {
          m.state(from)
            /** A code came in: the sheet asks first, whoever the link is from. A phone in use hears at once that it can't. */
            .on(newPhoneCodeRead, {
              to: [confirmingNewPhone, albumsNotBack],
              handler: (e, { context }) => {
                const { code, isInUse } = e.payload;
                context.set({ ...context.get(), asked: code });
                if (isInUse) return { state: albumsNotBack.create({ why: "notNew" }) };
                return { state: confirmingNewPhone };
              },
            });
        }

        m.state(enteringNewPhoneCode)
          /** What was pasted is not the link a computer shows for a new phone. */
          .on(noNewPhoneCodeRead, {
            to: [linkIsNotForNewPhone],
            handler: () => ({ state: linkIsNotForNewPhone }),
          });

        for (const from of [...entering, confirmingNewPhone]) {
          m.state(from)
            /** What is on screen stays; how the last try went shows once it is closed. */
            .on(bringingRead, {
              handler: (e, { context }) => {
                context.set({ ...context.get(), ...e.payload });
                return {};
              },
            })
            /** Nothing is asked for. */
            .on(closeNewPhone, {
              to: [noNewPhoneSheet, ...answers],
              handler: (_e, { context }) => {
                const next = restingOn(context.get().bringing);
                context.set(next.context);
                return { state: next.state };
              },
            });
        }

        for (const from of [confirmingNewPhone, albumsNotBack]) {
          m.state(from)
            /** The phone looks for the computer. A code it looked for before is left. */
            .on(agreeToNewPhone, {
              to: [reachingOwnComputer],
              handler: (_e, { context }) => {
                context.set({ asked: context.get().asked });
                return { state: reachingOwnComputer };
              },
            });
        }

        m.state(reachingOwnComputer)
          /** The backend brings the code to the computer, and goes on until the code ran out. */
          .effect({
            name: "bringingCodeForNewPhone",
            sends: [bringingBegan, bringingRefused, waitedForComputer],
            fn: async ({ signal, emit, context }) => {
              const { bringing, asked } = context.get();
              // It looks for this one already: the sheet was opened again.
              if (asked === undefined || bringing?.secret === asked.secret) return;
              const answer = await bring(asked, { port });
              if (!signal.aborted) emit(answer);
            },
          })
          /** The computer can have answered by now. */
          .on(bringingBegan, {
            to: answers,
            handler: (e, { context }) => {
              const { bringing } = e.payload;
              const { asked } = context.get();
              if (bringing?.secret !== asked?.secret) return {};
              context.set({ bringing, asked });
              const answer = answerOf(bringing);
              return answer === undefined ? {} : { state: answer };
            },
          })
          /** The backend did not take the code. */
          .on(bringingRefused, {
            to: [albumsNotBack],
            handler: (e) => ({ state: albumsNotBack.create(e.payload) }),
          })
          /** No answer yet: the sheet says what to check. */
          .on(waitedForComputer, {
            to: [ownComputerNotReached],
            handler: () => ({ state: ownComputerNotReached }),
          })
          /** Gives the computer 30 seconds to answer. */
          .effect({
            name: "waitForOwnComputer",
            sends: [waitedForComputer],
            fn: (input) =>
              withTimeout(REACH_OWN_COMPUTER_MS, {
                input,
                event: () => waitedForComputer.create(),
              }),
          });

        for (const from of [noNewPhoneSheet, ownComputerNotReached]) {
          m.state(from)
            /** The code this phone went on with was not taken. One that was stopped is no longer asked about. */
            .on(notBroughtAfterClose, {
              to: [albumsNotBack],
              handler: (e, { context }) => {
                const { code, why } = e.payload;
                if (context.get().asked?.secret !== code.secret) return {};
                return { state: albumsNotBack.create({ why }) };
              },
            });
        }

        for (const from of looking) {
          m.state(from)
            /** The computer answered, also when it is late. An answer about an earlier code changes nothing. */
            .on(bringingRead, {
              to: answers,
              handler: (e, { context }) => {
                const { bringing } = e.payload;
                const { asked } = context.get();
                if (bringing?.secret !== asked?.secret) return {};
                context.set({ bringing, asked });
                const answer = answerOf(bringing);
                return answer === undefined ? {} : { state: answer };
              },
            })
            /** The sheet closes and the phone goes on looking. */
            .on(closeNewPhone, {
              to: [noNewPhoneSheet],
              handler: () => ({ state: noNewPhoneSheet }),
            })
            /** The person gives up, and the code is forgotten. */
            .on(stopBringing, {
              to: [noNewPhoneSheet],
              handler: (_e, { context }) => {
                context.set({});
                return { state: noNewPhoneSheet, emit: [forgetBringing.create()] };
              },
            });
        }

        m.state(albumsAreBack)
          /** The person goes on to their albums. */
          .on(closeNewPhone, {
            to: [noNewPhoneSheet],
            handler: (_e, { context }) => {
              const person = context.get().bringing?.person ?? "";
              context.set({});
              return {
                state: noNewPhoneSheet,
                emit: [forgetBringing.create(), showAlbums.create({ person })],
              };
            },
          });

        m.state(albumsNotBack)
          /** The answer was seen. */
          .on(closeNewPhone, {
            to: [noNewPhoneSheet],
            handler: (_e, { context }) => {
              context.set({});
              return { state: noNewPhoneSheet, emit: [forgetBringing.create()] };
            },
          });
      },
    });
  },
});
