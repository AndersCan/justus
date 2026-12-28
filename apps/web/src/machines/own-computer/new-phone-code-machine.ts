import type { NewPhoneSummary, ShownComputerCode } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";
import { watchCodeEnd } from "./code-end";

/**
 * The person lost their phone: their computer shows a code for the new one. Somebody at the computer has
 * to ask for it. It works once, for 15 minutes, and the old phone can say no to the phone that used it
 * (docs/adr/0011-a-lost-phone.md).
 */

export type NewPhoneCodePort = Pick<typeof gateway.newPhone, "showCode">;

/** The code that shows, and the phone the computer named last, as the backend says. */
type Stand = Pick<NewPhoneSummary, "code" | "named">;

const nothingSaid: Stand = {};

/** No code shows. A phone that was named waits, or took the old one's place. */
const noNewPhoneCode = state("noNewPhoneCode")();
/** The backend makes a code. */
const makingNewPhoneCode = state("makingNewPhoneCode")();
/** The code shows as a QR code and as a link. */
const showingNewPhoneCode = state("showingNewPhoneCode")<{ code: ShownComputerCode }>();
/** Nobody used the code in time. */
const newPhoneCodeRanOut = state("newPhoneCodeRanOut")();
/** No code could be made. */
const newPhoneCodeNotMade = state("newPhoneCodeNotMade")();

/** Somebody at the computer asks for a code, or for a new one. */
export const showNewPhoneCode = event("showNewPhoneCode")();
/** Somebody at the computer puts the code away. It works no longer. */
export const hideNewPhoneCode = event("hideNewPhoneCode")();
/** The backend says which code works, and which phone came. */
export const newPhoneStandRead = event("newPhoneStandRead")<Stand>();

/** The backend made a code. */
const newPhoneCodeMade = event("newPhoneCodeMade")<Stand>();
/** The backend made no code. */
const newPhoneCodeFailed = event("newPhoneCodeFailed")();
/** The time of the code is over. */
const newPhoneCodeEnded = event("newPhoneCodeEnded")();

/** Tells the app to end the code. */
export const endNewPhoneCode = event("endNewPhoneCode")();

/** Whether the phone the computer named last came in since: one that waited already did not use this code. */
function isNewlyNamed(before: Stand, after: Stand): boolean {
  if (after.named?.state !== "waiting") return false;
  return before.named?.state !== "waiting" || before.named.endsAt !== after.named.endsAt;
}

/** What the backend says when it is asked for a code. */
function make(port: NewPhoneCodePort) {
  return port.showCode().then(
    ([error, summary]) => {
      if (error !== null) return newPhoneCodeFailed.create();
      return newPhoneCodeMade.create({ code: summary.code, named: summary.named });
    },
    () => newPhoneCodeFailed.create(),
  );
}

export const newPhoneCodeMachine = machine("newPhoneCode", {
  create: (options: { port?: NewPhoneCodePort }) => {
    const { port = gateway.newPhone } = options;
    return Actor({
      inputs: [showNewPhoneCode, hideNewPhoneCode, newPhoneStandRead],
      internal: [newPhoneCodeMade, newPhoneCodeFailed, newPhoneCodeEnded],
      outputs: [endNewPhoneCode],
      states: [
        noNewPhoneCode,
        makingNewPhoneCode,
        showingNewPhoneCode,
        newPhoneCodeRanOut,
        newPhoneCodeNotMade,
      ],
      initial: noNewPhoneCode,
      context: nothingSaid,
      setup: (m) => {
        for (const from of [
          noNewPhoneCode,
          showingNewPhoneCode,
          newPhoneCodeRanOut,
          newPhoneCodeNotMade,
        ]) {
          m.state(from)
            /** A code is made. The one before works no longer. */
            .on(showNewPhoneCode, {
              to: [makingNewPhoneCode],
              handler: () => ({ state: makingNewPhoneCode }),
            });
        }

        for (const from of [makingNewPhoneCode, newPhoneCodeRanOut, newPhoneCodeNotMade]) {
          m.state(from)
            /** How the phone that was named stands is remembered; what is on screen stays. */
            .on(newPhoneStandRead, {
              handler: (e, { context }) => {
                context.set(e.payload);
                return {};
              },
            });
        }

        m.state(makingNewPhoneCode)
          /** The backend makes the code at random. */
          .effect({
            name: "makingNewPhoneCode",
            sends: [newPhoneCodeMade, newPhoneCodeFailed],
            fn: async ({ signal, emit }) => {
              const answer = await make(port);
              if (!signal.aborted) emit(answer);
            },
          })
          /** The code shows. */
          .on(newPhoneCodeMade, {
            to: [showingNewPhoneCode, newPhoneCodeNotMade],
            handler: (e, { context }) => {
              context.set(e.payload);
              const { code } = e.payload;
              return { state: code ? showingNewPhoneCode.create({ code }) : newPhoneCodeNotMade };
            },
          })
          /** The page says so, with a button to try again. */
          .on(newPhoneCodeFailed, {
            to: [newPhoneCodeNotMade],
            handler: () => ({ state: newPhoneCodeNotMade }),
          });

        m.state(noNewPhoneCode)
          /** The computer shows a code since before this window opened, or a phone it named stands otherwise. */
          .on(newPhoneStandRead, {
            to: [showingNewPhoneCode],
            handler: (e, { context }) => {
              context.set(e.payload);
              const { code } = e.payload;
              return code ? { state: showingNewPhoneCode.create({ code }) } : {};
            },
          });

        m.state(showingNewPhoneCode)
          /** The backend can be late to say so when the computer slept. */
          .effect({
            name: "watchingNewPhoneCodeEnd",
            sends: [newPhoneCodeEnded],
            fn: ({ signal, emit, state: current }) => {
              watchCodeEnd(current.payload.code, {
                signal,
                isOver: () => emit(newPhoneCodeEnded.create()),
              });
            },
          })
          /** The code is refused from now on, so it goes. */
          .on(newPhoneCodeEnded, {
            to: [newPhoneCodeRanOut],
            handler: () => ({ state: newPhoneCodeRanOut }),
          })
          /** A phone used the code, or nobody came within 15 minutes. */
          .on(newPhoneStandRead, {
            to: [noNewPhoneCode, newPhoneCodeRanOut],
            handler: (e, { context }) => {
              const isUsed = isNewlyNamed(context.get(), e.payload);
              context.set(e.payload);
              if (e.payload.code) return {};
              return { state: isUsed ? noNewPhoneCode : newPhoneCodeRanOut };
            },
          })
          /** The code goes, and nobody can use it any more. */
          .on(hideNewPhoneCode, {
            to: [noNewPhoneCode],
            handler: () => ({ state: noNewPhoneCode, emit: [endNewPhoneCode.create()] }),
          });
      },
    });
  },
});
