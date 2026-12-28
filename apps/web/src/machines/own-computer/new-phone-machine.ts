import { Actor, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * Design only, no app code runs it yet. A new phone after the old one was lost:
 * it scans a code on the person's own computer and gets the albums back. It is
 * Admin again only once the old phone has had its time to say no, so a stolen
 * computer cannot take the albums over unseen.
 */

/** How long the new phone tries to reach the computer; the same wait as joining an album. */
export const REACH_OWN_COMPUTER_MS = 30_000;

/** The last code this phone sent to a computer; "" when none can bring the albums. */
type NewPhoneContext = { sentCode: string };

const nothingSent: NewPhoneContext = { sentCode: "" };

/** The first screen on a new phone, with "I had Justus before". */
const choosingHowToStart = state("choosingHowToStart")();
/** The screen scans the code for a new phone on the computer, or takes it as text. */
const enteringNewPhoneCode = state("enteringNewPhoneCode")();
/** The phone brings the code to the computer and waits for its answer. */
const reachingOwnComputer = state("reachingOwnComputer")<{ code: string }>();
/** The computer gives the phone every album to look at. It is not the person's phone for anybody else yet: the old phone can still say no. */
const albumsBackToLookAt = state("albumsBackToLookAt")<{ person: string }>();
/** Everybody takes this as the person's phone now. It is Admin of the albums the person made. From here it is used like any phone. A no of the old phone that is heard late still counts. */
const backAsAdmin = state("backAsAdmin")<{ person: string }>();
/** The old phone said no. The albums are gone from this phone. */
const refusedByOldPhone = state("refusedByOldPhone")();
/** The code no longer works. The computer can show a new one. */
const newPhoneCodeTooOld = state("newPhoneCodeTooOld")();
/** The computer did not answer: it is off, or not connected. */
const ownComputerNotReached = state("ownComputerNotReached")();

/** The person taps "I had Justus before". */
export const bringAlbumsBack = event("bringAlbumsBack")();
/** The person scanned or pasted the code. */
export const enterNewPhoneCode = event("enterNewPhoneCode")<{
  /** @example "moss-bell" */
  code: string;
}>();
/** The person goes back to the first screen. */
export const goBackToStart = event("goBackToStart")();
/** The computer took the code and gives this phone the albums. */
export const albumsCameBack = event("albumsCameBack")<{
  /** @example "moss-bell" */
  code: string;
  /** @example "Anders" */
  person: string;
}>();
/** The computer says that the code no longer works. */
export const newPhoneCodeWasTooOld = event("newPhoneCodeWasTooOld")<{
  /** @example "moss-bell" */
  code: string;
}>();
/** The computer and the other phones took this one as the person's phone. */
export const otherPhonesFollow = event("otherPhonesFollow")();
/** The old phone said that this is not the person. */
export const oldPhoneSaidNo = event("oldPhoneSaidNo")();
/** The computer did not answer in time. */
const waitedTooLongForComputer = event("waitedTooLongForComputer")();

/** Brings the code to the computer. */
export const claimAsNewPhone = event("claimAsNewPhone")<{ code: string }>();
/** Deletes the albums from this phone. */
export const deleteAlbumsHere = event("deleteAlbumsHere")();

export const newPhoneMachine = machine("newPhone", {
  create: ({ clock }) =>
    Actor({
      clock,
      inputs: [
        bringAlbumsBack,
        enterNewPhoneCode,
        goBackToStart,
        albumsCameBack,
        newPhoneCodeWasTooOld,
        otherPhonesFollow,
        oldPhoneSaidNo,
      ],
      internal: [waitedTooLongForComputer],
      outputs: [claimAsNewPhone, deleteAlbumsHere],
      states: [
        choosingHowToStart,
        enteringNewPhoneCode,
        reachingOwnComputer,
        albumsBackToLookAt,
        backAsAdmin,
        refusedByOldPhone,
        newPhoneCodeTooOld,
        ownComputerNotReached,
      ],
      initial: choosingHowToStart,
      context: nothingSent,
      setup: (m) => {
        m.state(choosingHowToStart)
          /** The phone is ready to scan. */
          .on(bringAlbumsBack, {
            to: [enteringNewPhoneCode],
            handler: () => ({ state: enteringNewPhoneCode }),
          });

        for (const from of [
          enteringNewPhoneCode,
          reachingOwnComputer,
          newPhoneCodeTooOld,
          ownComputerNotReached,
          refusedByOldPhone,
        ]) {
          m.state(from)
            /** Back to the first screen. A code that was sent can still bring the albums back. */
            .on(goBackToStart, {
              to: [choosingHowToStart],
              handler: () => ({ state: choosingHowToStart }),
            });
        }

        for (const from of [enteringNewPhoneCode, newPhoneCodeTooOld, ownComputerNotReached]) {
          m.state(from)
            /** The code goes to the computer. */
            .on(enterNewPhoneCode, {
              to: [reachingOwnComputer],
              handler: (e, { context }) => {
                const { code } = e.payload;
                context.set({ sentCode: code });
                return {
                  state: reachingOwnComputer.create({ code }),
                  emit: [claimAsNewPhone.create({ code })],
                };
              },
            });
        }

        for (const from of [
          reachingOwnComputer,
          ownComputerNotReached,
          choosingHowToStart,
          enteringNewPhoneCode,
        ]) {
          m.state(from)
            /** The albums are back to look at. An answer that comes late counts too, also on the first screen. */
            .on(albumsCameBack, {
              to: [albumsBackToLookAt, from],
              handler: (e, { context }) => {
                const { code, person } = e.payload;
                return code === context.get().sentCode
                  ? { state: albumsBackToLookAt.create({ person }) }
                  : {};
              },
            });
        }

        m.state(reachingOwnComputer)
          /** The code no longer works. An answer about an earlier code changes nothing. */
          .on(newPhoneCodeWasTooOld, {
            to: [newPhoneCodeTooOld, reachingOwnComputer],
            handler: (e, { context }) =>
              e.payload.code === context.get().sentCode ? { state: newPhoneCodeTooOld } : {},
          })
          /** No answer: the screen says so and the code can be tried again. */
          .on(waitedTooLongForComputer, {
            to: [ownComputerNotReached],
            handler: () => ({ state: ownComputerNotReached }),
          })
          /** Gives the computer 30 seconds to answer. */
          .effect({
            name: "waitForOwnComputer",
            sends: [waitedTooLongForComputer],
            fn: (input) =>
              withTimeout(REACH_OWN_COMPUTER_MS, {
                input,
                event: () => waitedTooLongForComputer.create(),
              }),
          });

        m.state(albumsBackToLookAt)
          /** The old phone agreed or stayed silent: this is the person's phone now. */
          .on(otherPhonesFollow, {
            to: [backAsAdmin],
            handler: (_e, { state: current }) => ({
              state: backAsAdmin.create({ person: current.payload.person }),
            }),
          })
          /** The person gives up on this phone: the albums go from it. */
          .on(goBackToStart, {
            to: [choosingHowToStart],
            handler: (_e, { context }) => {
              context.set({ sentCode: "" });
              return { state: choosingHowToStart, emit: [deleteAlbumsHere.create()] };
            },
          });

        for (const from of [choosingHowToStart, enteringNewPhoneCode, newPhoneCodeTooOld]) {
          m.state(from)
            /** The old phone said no before the albums came: they do not come any more. */
            .on(oldPhoneSaidNo, {
              to: [from],
              handler: (_e, { context }) => {
                context.set({ sentCode: "" });
                return {};
              },
            });
        }

        for (const from of [
          reachingOwnComputer,
          ownComputerNotReached,
          albumsBackToLookAt,
          backAsAdmin,
        ]) {
          m.state(from)
            /** The old phone said no, before the albums came or late: this phone has no albums. */
            .on(oldPhoneSaidNo, {
              to: [refusedByOldPhone],
              handler: (_e, { context }) => {
                context.set({ sentCode: "" });
                return { state: refusedByOldPhone, emit: [deleteAlbumsHere.create()] };
              },
            });
        }
      },
    }),
});
