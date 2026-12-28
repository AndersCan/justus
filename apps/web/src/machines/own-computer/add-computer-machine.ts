import { Actor, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * Design only, no app code runs it yet. The phone adds the person's own
 * computer: scan or paste the code the computer shows, once. From then on the
 * computer saves every album of this person, also ones they join later. One of
 * these runs for each computer.
 */

/** How long the phone tries to reach the computer; the same wait as joining an album. */
export const REACH_COMPUTER_MS = 30_000;

/** The last code this phone sent to a computer; "" when there is none. A yes to any other code is not for this phone. */
type AddComputerContext = { sentCode: string };

const nothingSent: AddComputerContext = { sentCode: "" };

/** Settings › Your computers, with "Add a computer". */
const showingComputers = state("showingComputers")();
/** The sheet scans the code on the computer, or takes it as text. */
const enteringComputerCode = state("enteringComputerCode")();
/** The phone brings the code to the computer and waits for its answer. */
const reachingComputer = state("reachingComputer")<{ code: string }>();
/** The computer is this person's, and photos are on their way: "42 photos left to save to Home Mac". */
const savingAlbums = state("savingAlbums")<{ computer: string; photosLeft: number }>();
/** The computer has every photo of every album. A new photo starts the count again. */
const everyAlbumSaved = state("everyAlbumSaved")<{ computer: string }>();
/** The code ran out. The computer can show a new one. */
const codeTooOld = state("codeTooOld")();
/** Somebody else used this code first, so the computer is theirs until it is started over. */
const codeUsedBySomebodyElse = state("codeUsedBySomebodyElse")();
/** The computer did not answer: it is off, or not connected. */
const computerNotReached = state("computerNotReached")();

/** The person taps "Add a computer". */
export const openAddComputer = event("openAddComputer")();
/** The person scanned or pasted the code. */
export const enterComputerCode = event("enterComputerCode")<{
  /** @example "river-lamp" */
  code: string;
}>();
/** The person closes the sheet. */
export const closeAddComputer = event("closeAddComputer")();
/** The computer took the code and belongs to this person now. */
export const computerAdded = event("computerAdded")<{
  /** @example "river-lamp" */
  code: string;
  /** @example "Home Mac" */
  computer: string;
  /** @example 42 */
  photosLeft: number;
}>();
/** The computer says that the code ran out. */
export const codeWasTooOld = event("codeWasTooOld")<{
  /** @example "river-lamp" */
  code: string;
}>();
/** The computer says that somebody else used the code. */
export const codeWasUsed = event("codeWasUsed")<{
  /** @example "river-lamp" */
  code: string;
}>();
/** The computer was started over or shut out, so it is not this person's any more. */
export const computerIsGone = event("computerIsGone")();
/** The newest count from the computer: how many photos and videos it still has to save, over all albums. */
export const photosLeftChanged = event("photosLeftChanged")<{
  /** @example 42 */
  photosLeft: number;
}>();
/** The computer did not answer in time. */
const waitedTooLong = event("waitedTooLong")();

/** Tells the app to bring the code, with proof of who this is, to the computer. */
export const claimComputer = event("claimComputer")<{ code: string }>();

export const addComputerMachine = machine("addComputer", {
  create: ({ clock }) =>
    Actor({
      clock,
      inputs: [
        openAddComputer,
        enterComputerCode,
        closeAddComputer,
        computerAdded,
        codeWasTooOld,
        codeWasUsed,
        computerIsGone,
        photosLeftChanged,
      ],
      internal: [waitedTooLong],
      outputs: [claimComputer],
      states: [
        showingComputers,
        enteringComputerCode,
        reachingComputer,
        savingAlbums,
        everyAlbumSaved,
        codeTooOld,
        codeUsedBySomebodyElse,
        computerNotReached,
      ],
      initial: showingComputers,
      context: nothingSent,
      setup: (m) => {
        m.state(showingComputers)
          /** The sheet opens, ready to scan. */
          .on(openAddComputer, {
            to: [enteringComputerCode],
            handler: () => ({ state: enteringComputerCode }),
          });

        for (const from of [
          enteringComputerCode,
          codeTooOld,
          codeUsedBySomebodyElse,
          computerNotReached,
        ]) {
          m.state(from)
            /** The code goes to the computer. */
            .on(enterComputerCode, {
              to: [reachingComputer],
              handler: (e, { context }) => {
                const { code } = e.payload;
                context.set({ sentCode: code });
                return {
                  state: reachingComputer.create({ code }),
                  emit: [claimComputer.create({ code })],
                };
              },
            });
        }

        for (const from of [
          enteringComputerCode,
          reachingComputer,
          codeTooOld,
          codeUsedBySomebodyElse,
          computerNotReached,
        ]) {
          m.state(from)
            /** Back to the list of computers. A code that was sent can still get its yes. */
            .on(closeAddComputer, {
              to: [showingComputers],
              handler: () => ({ state: showingComputers }),
            });
        }

        for (const from of [
          reachingComputer,
          computerNotReached,
          showingComputers,
          enteringComputerCode,
        ]) {
          m.state(from)
            /** The computer is this person's and starts saving every album. An answer that comes late counts too, also after the sheet was closed. */
            .on(computerAdded, {
              to: [savingAlbums, everyAlbumSaved, from],
              handler: (e, { context }) => {
                const { code, computer, photosLeft } = e.payload;
                if (code !== context.get().sentCode) return {};
                return photosLeft > 0
                  ? { state: savingAlbums.create({ computer, photosLeft }) }
                  : { state: everyAlbumSaved.create({ computer }) };
              },
            });
        }

        m.state(reachingComputer)
          /** No answer: the sheet says so and the code can be tried again. */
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

        for (const from of [reachingComputer, computerNotReached]) {
          m.state(from)
            /** The code ran out. An answer about an earlier code changes nothing. */
            .on(codeWasTooOld, {
              to: [codeTooOld, from],
              handler: (e, { context }) =>
                e.payload.code === context.get().sentCode ? { state: codeTooOld } : {},
            })
            /** Somebody else was first. An answer about an earlier code changes nothing. */
            .on(codeWasUsed, {
              to: [codeUsedBySomebodyElse, from],
              handler: (e, { context }) =>
                e.payload.code === context.get().sentCode ? { state: codeUsedBySomebodyElse } : {},
            });
        }

        for (const from of [savingAlbums, everyAlbumSaved]) {
          m.state(from)
            /** The computer was started over or shut out: it goes from the list, and can be added again with a new code. */
            .on(computerIsGone, {
              to: [showingComputers],
              handler: (_e, { context }) => {
                context.set({ sentCode: "" });
                return { state: showingComputers };
              },
            })
            /** The count changes: at none left, every album is saved; a new photo starts it again. */
            .on(photosLeftChanged, {
              to: [savingAlbums, everyAlbumSaved],
              handler: (e, { state: current }) => {
                const { computer } = current.payload;
                const { photosLeft } = e.payload;
                return photosLeft > 0
                  ? { state: savingAlbums.create({ computer, photosLeft }) }
                  : { state: everyAlbumSaved.create({ computer }) };
              },
            });
        }
      },
    }),
});
