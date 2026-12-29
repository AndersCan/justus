import type { ComputersSummary, ShownComputerCode } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway } from "../../gateway";
import { watchCodeEnd } from "./code-end";

/**
 * The person's own computer, in its window: it shows a code that works once, and then belongs to who
 * used it. Somebody at the computer has to ask for the code: its ID alone lets nobody claim it. The
 * backend makes the code and ends it after 15 minutes. Somebody at the computer can start it over: it
 * deletes what it saved the next time Justus opens, and is nobody's (docs/adr/0009-a-person-has-devices.md).
 */

export type ComputerCodePort = Pick<typeof gateway.computers, "showCode">;

type Owner = NonNullable<ComputersSummary["owner"]>;

/** This computer is nobody's, and shows no code. */
const noComputerCode = state("noComputerCode")();
/** The backend makes a code. */
const makingCode = state("makingCode")();
/** The code shows as a QR code and as a link. It works once, for 15 minutes. */
const showingCode = state("showingCode")<{ code: ShownComputerCode }>();
/** Nobody used the code in time. The computer is still nobody's. */
const codeRanOut = state("codeRanOut")();
/** No code could be made. */
const codeNotMade = state("codeNotMade")();
/** The computer belongs to this person, saves their albums and says whose it is. */
const belongsToPerson = state("belongsToPerson")<{ owner: Owner }>();
/** The person shut this computer out. It keeps what it saved and gets nothing more. */
const shutOutByPerson = state("shutOutByPerson")<{ owner: Owner }>();
/** Somebody asked to start this computer over. The next time Justus opens it deletes everything saved here. */
const waitingToReopen = state("waitingToReopen")();

interface ComputerCodeContext {
  /** Whose the computer is, as heard last: they can call themselves something else later. */
  owner?: Owner;
}

const nobodys: ComputerCodeContext = {};

/** Somebody at the computer asks for a code, or for a new one. */
export const showCode = event("showCode")();
/** Somebody at the computer puts the code away. It works no longer. */
export const hideCode = event("hideCode")();
/** The backend says whose the computer is and which code works. */
export const ownStandRead = event("ownStandRead")<{
  owner?: Owner;
  code?: ShownComputerCode;
}>();

/** The backend made a code, or said whose the computer is. */
const codeMade = event("codeMade")<{ owner?: Owner; code?: ShownComputerCode }>();
/** The backend made no code. */
const codeFailed = event("codeFailed")();
/** The time of the code is over. */
const codeEnded = event("codeEnded")();

/** Tells the app to end the code. */
export const endCode = event("endCode")();

function ofOwner(owner: Owner) {
  if (owner.willStartOver) return waitingToReopen.create(undefined);
  return owner.isShutOut ? shutOutByPerson.create({ owner }) : belongsToPerson.create({ owner });
}

/** What the backend says when it is asked for a code. */
function make(port: ComputerCodePort) {
  return port.showCode().then(
    ([error, summary]) => {
      if (error !== null) return codeFailed.create();
      const { owner, code } = summary;
      return codeMade.create({ owner, code });
    },
    () => codeFailed.create(),
  );
}

export const computerCodeMachine = machine("computerCode", {
  create: (options: { port?: ComputerCodePort }) => {
    const { port = gateway.computers } = options;
    return Actor({
      inputs: [showCode, hideCode, ownStandRead],
      internal: [codeMade, codeFailed, codeEnded],
      outputs: [endCode],
      states: [
        noComputerCode,
        makingCode,
        showingCode,
        codeRanOut,
        codeNotMade,
        belongsToPerson,
        shutOutByPerson,
        waitingToReopen,
      ],
      initial: noComputerCode,
      context: nobodys,
      setup: (m) => {
        const owned = [belongsToPerson, shutOutByPerson, waitingToReopen];

        for (const from of [noComputerCode, showingCode, codeRanOut, codeNotMade]) {
          m.state(from)
            /** A code is made. The one before works no longer. */
            .on(showCode, { to: [makingCode], handler: () => ({ state: makingCode }) });
        }

        m.state(makingCode)
          /** The backend makes the code at random. */
          .effect({
            name: "makingCode",
            sends: [codeMade, codeFailed],
            fn: async ({ signal, emit }) => {
              const answer = await make(port);
              if (!signal.aborted) emit(answer);
            },
          })
          /** The code shows. */
          .on(codeMade, {
            to: [showingCode, codeNotMade, ...owned],
            handler: (e) => {
              const { owner, code } = e.payload;
              if (owner) return { state: ofOwner(owner) };
              return { state: code ? showingCode.create({ code }) : codeNotMade };
            },
          })
          /** The sheet says so, with a button to try again. */
          .on(codeFailed, { to: [codeNotMade], handler: () => ({ state: codeNotMade }) });

        m.state(noComputerCode)
          /** The computer is somebody's, or shows a code since before this window opened. */
          .on(ownStandRead, {
            to: [showingCode, ...owned],
            handler: (e) => {
              const { owner, code } = e.payload;
              if (owner) return { state: ofOwner(owner) };
              return code ? { state: showingCode.create({ code }) } : {};
            },
          });

        for (const from of [makingCode, codeRanOut, codeNotMade]) {
          m.state(from)
            /** The computer turns out to be somebody's. */
            .on(ownStandRead, {
              to: owned,
              handler: (e) => {
                const { owner } = e.payload;
                return owner ? { state: ofOwner(owner) } : {};
              },
            });
        }

        m.state(showingCode)
          /** The backend can be late to say so when the computer slept. */
          .effect({
            name: "watchingCodeEnd",
            sends: [codeEnded],
            fn: ({ signal, emit, state: current }) => {
              watchCodeEnd(current.payload.code, {
                signal,
                isOver: () => emit(codeEnded.create()),
              });
            },
          })
          /** The code is refused from now on, so it goes. */
          .on(codeEnded, { to: [codeRanOut], handler: () => ({ state: codeRanOut }) })
          /** A phone used the code, or nobody came within 15 minutes. */
          .on(ownStandRead, {
            to: [codeRanOut, ...owned],
            handler: (e) => {
              const { owner, code } = e.payload;
              if (owner) return { state: ofOwner(owner) };
              return code ? {} : { state: codeRanOut };
            },
          })
          /** The code goes, and nobody can use it any more. */
          .on(hideCode, {
            to: [noComputerCode],
            handler: () => ({ state: noComputerCode, emit: [endCode.create()] }),
          });

        for (const from of owned) {
          m.state(from)
            /** The person shut the computer out, or somebody at the computer starts it over. */
            .on(ownStandRead, {
              to: [noComputerCode, ...owned],
              handler: (e, { context }) => {
                const { owner } = e.payload;
                context.set({ owner });
                return { state: owner ? ofOwner(owner) : noComputerCode };
              },
            });
        }
      },
    });
  },
});
