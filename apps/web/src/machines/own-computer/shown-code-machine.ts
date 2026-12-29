import type { ShownComputerCode } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";
import { askBackend, type Reply } from "../actor-utils";

/**
 * A computer shows a code in its window: one that gives it to the person who uses it
 * (docs/adr/0009-a-person-has-devices.md), or one that gives a new phone the albums of the lost one
 * (docs/adr/0011-a-lost-phone.md). Somebody at the computer has to ask for it: its ID alone lets nobody
 * in. The backend makes the code; it works once and ends after 15 minutes.
 */

export interface ShownCodePort {
  showCode: () => Promise<Reply<{ code?: ShownComputerCode }>>;
}

/** How often a window looks whether its code is over. One timer for the whole time stands still while the computer sleeps. */
const LOOK_AGAIN_MS = 5_000;

/** No code shows. */
const noCode = state("noCode")();
/** The backend makes a code. */
const makingCode = state("makingCode")();
/** The code shows as a QR code and as a link. */
const showingCode = state("showingCode")<{ code: ShownComputerCode }>();
/** Nobody used the code in time. */
const codeRanOut = state("codeRanOut")();
/** No code could be made. */
const codeNotMade = state("codeNotMade")();

/** Somebody at the computer asks for a code, or for a new one. */
export const showCode = event("showCode")();
/** Somebody at the computer puts the code away. It works no longer. */
export const hideCode = event("hideCode")();
/** The backend says which code works. `isUsed`: somebody used the one before. */
export const shownCodeRead = event("shownCodeRead")<{
  code?: ShownComputerCode;
  isUsed?: boolean;
}>();

/** The backend made a code. Without one the computer is not free to show any. */
const codeMade = event("codeMade")<{ code?: ShownComputerCode }>();
/** The backend made no code. */
const codeFailed = event("codeFailed")();
/** The time of the code is over. */
const codeEnded = event("codeEnded")();

/** Tells the app to end the code. */
export const endCode = event("endCode")();

export const shownCodeMachine = machine("shownCode", {
  create: (options: { port?: ShownCodePort }) => {
    const { port = gateway.computers } = options;
    return Actor({
      inputs: [showCode, hideCode, shownCodeRead],
      internal: [codeMade, codeFailed, codeEnded],
      outputs: [endCode],
      states: [noCode, makingCode, showingCode, codeRanOut, codeNotMade],
      initial: noCode,
      setup: (m) => {
        for (const from of [noCode, showingCode, codeRanOut, codeNotMade]) {
          m.state(from)
            /** A code is made. The one before works no longer. */
            .on(showCode, { to: [makingCode], handler: () => ({ state: makingCode }) });
        }

        m.state(makingCode)
          /** The backend makes the code at random. */
          .effect({
            name: "makingCode",
            sends: [codeMade, codeFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.showCode(),
                done: ({ code }) => codeMade.create({ code }),
                failed: () => codeFailed.create(),
              }),
          })
          /** The code shows. */
          .on(codeMade, {
            to: [showingCode, codeNotMade],
            handler: (e) => {
              const { code } = e.payload;
              return { state: code ? showingCode.create({ code }) : codeNotMade };
            },
          })
          /** The page says so, with a button to try again. */
          .on(codeFailed, { to: [codeNotMade], handler: () => ({ state: codeNotMade }) });

        m.state(noCode)
          /** The computer shows a code since before this window opened. */
          .on(shownCodeRead, {
            to: [showingCode],
            handler: (e) => {
              const { code } = e.payload;
              return code ? { state: showingCode.create({ code }) } : {};
            },
          });

        m.state(showingCode)
          /** The backend can be late to say so when the computer slept. */
          .effect({
            name: "watchingCodeEnd",
            sends: [codeEnded],
            fn: ({ signal, emit, state: current }) => {
              const { endsAt } = current.payload.code;
              const timer = setInterval(() => {
                if (Date.now() >= endsAt) emit(codeEnded.create());
              }, LOOK_AGAIN_MS);
              signal.addEventListener("abort", () => clearInterval(timer));
            },
          })
          /** The code is refused from now on, so it goes. */
          .on(codeEnded, { to: [codeRanOut], handler: () => ({ state: codeRanOut }) })
          /** Somebody used the code, or nobody came within 15 minutes. */
          .on(shownCodeRead, {
            to: [noCode, codeRanOut],
            handler: (e) => {
              const { code, isUsed } = e.payload;
              if (code) return {};
              return { state: isUsed ? noCode : codeRanOut };
            },
          })
          /** The code goes, and nobody can use it any more. */
          .on(hideCode, {
            to: [noCode],
            handler: () => ({ state: noCode, emit: [endCode.create()] }),
          });
      },
    });
  },
});
