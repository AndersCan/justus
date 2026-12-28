import { Actor, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * Design only, no app code runs it yet. The person's own computer, in its
 * window or on the command line: it shows a code that works once, and then
 * belongs to who used it. Every code is made at random; the ones here are examples. Its ID alone lets nobody claim it. Later it can show
 * another code, for a new phone after the old one is lost.
 */

/** Placeholder, not decided: how long a code works. */
export const COMPUTER_CODE_MS = 15 * 60_000;

/** The new phone this computer brought in last, and with which code. */
type ComputerCodeContext = { lastNewPhone?: { code: string; phone: string } };

const noNewPhoneYet: ComputerCodeContext = {};

type NewPhoneClaim = { code: string; phone: string };

/** True for the phone that was brought in last, with the code it used. */
function isLastNewPhone(known: ComputerCodeContext, options: NewPhoneClaim) {
  const { code, phone } = options;
  return known.lastNewPhone?.code === code && known.lastNewPhone.phone === phone;
}

/** The computer is new and has no code yet: the first code is shown at random, by the page, and never a fixed one. */
const noCodeYet = state("noCodeYet")();
/** The computer is nobody's yet. Placeholder, not decided: the code works for 15 minutes, and then a new one can be shown. */
const showingCode = state("showingCode")<{ code: string }>();
/** Nobody used the code in time. The computer is still nobody's. */
const codeRanOut = state("codeRanOut")();
/** The computer belongs to this person, saves their albums and says whose it is. */
const belongsToPerson = state("belongsToPerson")<{ person: string }>();
/** Somebody at the computer asked for a code for a new phone. Placeholder, not decided: it works for 15 minutes. */
const showingNewPhoneCode = state("showingNewPhoneCode")<{ code: string; person: string }>();
/** The person shut this computer out, and it deleted what it saved. It can be started over for somebody else. */
const shutOutByPerson = state("shutOutByPerson")();

/** Somebody at the computer asks for a new code. */
export const showNewCode = event("showNewCode")<{
  /** @example "cloud-stone" */
  code: string;
}>();
/** A phone brought a code, and proved whose it is. */
export const codeWasEntered = event("codeWasEntered")<{
  /** @example "river-lamp" */
  code: string;
  /** @example "Anders" */
  person: string;
}>();
/** Somebody at the computer starts it over: it forgets whose it was, deletes what it saved, and is a new computer for everybody. */
export const startComputerOver = event("startComputerOver")<{
  /** @example "cloud-stone" */
  code: string;
}>();
/** Somebody at the computer asks for a code for a new phone. */
export const showCodeForNewPhone = event("showCodeForNewPhone")<{
  /** @example "moss-bell" */
  code: string;
}>();
/** A new phone brought a code. */
export const newPhoneCame = event("newPhoneCame")<{
  /** @example "moss-bell" */
  code: string;
  /** @example "new phone" */
  phone: string;
}>();
/** Somebody at the computer closes the code for a new phone. */
export const hideNewPhoneCode = event("hideNewPhoneCode")();
/** The person's phone shut this computer out. */
export const shutOutHeard = event("shutOutHeard")();
/** The time for the code is over. */
const codeTimeIsOver = event("codeTimeIsOver")();

/** Tells the phone that the computer is its person's, and starts saving every album. */
export const saveEveryAlbum = event("saveEveryAlbum")<{ person: string }>();
/** Tells the phone that this code no longer works. */
export const sayCodeTooOld = event("sayCodeTooOld")<{ code: string }>();
/** Tells the phone that somebody else used the code. */
export const sayCodeUsed = event("sayCodeUsed")<{ code: string }>();
/** Tells the person's phone that this computer was started over and is not theirs any more. */
export const sayStartedOver = event("sayStartedOver")<{ person: string }>();
/** Deletes everything this computer saved for the person. */
export const deleteEverythingSaved = event("deleteEverythingSaved")();
/** Gives the new phone the albums to look at, and tells the old phone and everybody in the albums, who wait for its answer first. */
export const bringInNewPhone = event("bringInNewPhone")<{ person: string; phone: string }>();

export const computerCodeMachine = machine("computerCode", {
  create: ({ clock }) =>
    Actor({
      clock,
      inputs: [
        showNewCode,
        codeWasEntered,
        startComputerOver,
        showCodeForNewPhone,
        newPhoneCame,
        hideNewPhoneCode,
        shutOutHeard,
      ],
      internal: [codeTimeIsOver],
      outputs: [
        saveEveryAlbum,
        sayCodeTooOld,
        sayCodeUsed,
        sayStartedOver,
        deleteEverythingSaved,
        bringInNewPhone,
      ],
      states: [
        noCodeYet,
        showingCode,
        codeRanOut,
        belongsToPerson,
        showingNewPhoneCode,
        shutOutByPerson,
      ],
      initial: noCodeYet,
      context: noNewPhoneYet,
      setup: (m) => {
        m.state(noCodeYet)
          /** The first code, made at random, is shown. It is the only way a computer gets a code. */
          .on(showNewCode, {
            to: [showingCode],
            handler: (e) => ({ state: showingCode.create({ code: e.payload.code }) }),
          });
        m.state(showingCode)
          /** The first phone with this code gets the computer, and the code is used up. An earlier code no longer works. */
          .on(codeWasEntered, {
            to: [belongsToPerson, showingCode],
            handler: (e, { state: current }) => {
              const { code, person } = e.payload;
              if (code !== current.payload.code) {
                return { emit: [sayCodeTooOld.create({ code: e.payload.code })] };
              }
              return {
                state: belongsToPerson.create({ person }),
                emit: [saveEveryAlbum.create({ person })],
              };
            },
          })
          /** Another code takes the place of this one. */
          .on(showNewCode, {
            to: [showingCode],
            handler: (e) => ({ state: showingCode.create({ code: e.payload.code }) }),
          })
          /** Nobody came in time. */
          .on(codeTimeIsOver, { to: [codeRanOut], handler: () => ({ state: codeRanOut }) })
          /** The code works for a limited time. */
          .effect({
            name: "codeTime",
            sends: [codeTimeIsOver],
            fn: (input) =>
              withTimeout(COMPUTER_CODE_MS, { input, event: () => codeTimeIsOver.create() }),
          });

        m.state(codeRanOut)
          /** A phone comes too late and is told so. */
          .on(codeWasEntered, {
            to: [codeRanOut],
            handler: (e) => ({ emit: [sayCodeTooOld.create({ code: e.payload.code })] }),
          })
          /** A new code shows, with its own time. */
          .on(showNewCode, {
            to: [showingCode],
            handler: (e) => ({ state: showingCode.create({ code: e.payload.code }) }),
          });

        for (const from of [belongsToPerson, showingNewPhoneCode]) {
          m.state(from)
            /** Somebody else comes with the used code and is told so. The same person again, whose phone missed the answer, gets it once more. */
            .on(codeWasEntered, {
              to: [from],
              handler: (e, { state: current }) => {
                const { person } = current.payload;
                return e.payload.person === person
                  ? { emit: [saveEveryAlbum.create({ person })] }
                  : { emit: [sayCodeUsed.create({ code: e.payload.code })] };
              },
            });
        }

        for (const from of [belongsToPerson, showingNewPhoneCode]) {
          m.state(from)
            /** It is the wrong person's: their phone is told, and the computer deletes what it saved and shows a fresh code. */
            .on(startComputerOver, {
              to: [showingCode],
              handler: (e, { state: current, context }) => {
                context.set({});
                return {
                  state: showingCode.create({ code: e.payload.code }),
                  emit: [
                    sayStartedOver.create({ person: current.payload.person }),
                    deleteEverythingSaved.create(),
                  ],
                };
              },
            });
        }

        m.state(belongsToPerson)
          /** A new phone comes when no code for one shows, and is told that its code does not work. The phone that was brought in last and missed the answer gets it once more. */
          .on(newPhoneCame, {
            to: [belongsToPerson],
            handler: (e, { state: current, context }) =>
              isLastNewPhone(context.get(), e.payload)
                ? {
                    emit: [
                      bringInNewPhone.create({
                        person: current.payload.person,
                        phone: e.payload.phone,
                      }),
                    ],
                  }
                : { emit: [sayCodeTooOld.create({ code: e.payload.code })] },
          })
          /** The phone is lost: a code for the new one shows. */
          .on(showCodeForNewPhone, {
            to: [showingNewPhoneCode],
            handler: (e, { state: current }) => ({
              state: showingNewPhoneCode.create({
                code: e.payload.code,
                person: current.payload.person,
              }),
            }),
          })
          /** The person shut the computer out. */
          .on(shutOutHeard, {
            to: [shutOutByPerson],
            handler: (_e, { context }) => {
              context.set({});
              return { state: shutOutByPerson, emit: [deleteEverythingSaved.create()] };
            },
          });

        m.state(showingNewPhoneCode)
          /** The new phone gets the albums, and the old phone and everybody in them are told. The phone that was brought in last gets its answer once more, and any other code no longer works. */
          .on(newPhoneCame, {
            to: [belongsToPerson, showingNewPhoneCode],
            handler: (e, { state: current, context }) => {
              const { code, person } = current.payload;
              const { phone } = e.payload;
              if (isLastNewPhone(context.get(), e.payload)) {
                return { emit: [bringInNewPhone.create({ person, phone })] };
              }
              if (e.payload.code !== code) {
                return { emit: [sayCodeTooOld.create({ code: e.payload.code })] };
              }
              context.set({ lastNewPhone: e.payload });
              return {
                state: belongsToPerson.create({ person }),
                emit: [bringInNewPhone.create({ person, phone: e.payload.phone })],
              };
            },
          })
          /** The code is closed and works no longer. */
          .on(hideNewPhoneCode, {
            to: [belongsToPerson],
            handler: (_e, { state: current }) => ({
              state: belongsToPerson.create({ person: current.payload.person }),
            }),
          })
          /** No phone came in time. */
          .on(codeTimeIsOver, {
            to: [belongsToPerson],
            handler: (_e, { state: current }) => ({
              state: belongsToPerson.create({ person: current.payload.person }),
            }),
          })
          /** The person shut the computer out while the code showed. */
          .on(shutOutHeard, {
            to: [shutOutByPerson],
            handler: (_e, { context }) => {
              context.set({});
              return { state: shutOutByPerson, emit: [deleteEverythingSaved.create()] };
            },
          })
          /** The code works for a limited time. */
          .effect({
            name: "newPhoneCodeTime",
            sends: [codeTimeIsOver],
            fn: (input) =>
              withTimeout(COMPUTER_CODE_MS, { input, event: () => codeTimeIsOver.create() }),
          });

        for (const from of [showingCode, codeRanOut, shutOutByPerson]) {
          m.state(from)
            /** A new phone comes when no code for one shows, and is told that its code does not work. */
            .on(newPhoneCame, {
              to: [from],
              handler: (e) => ({ emit: [sayCodeTooOld.create({ code: e.payload.code })] }),
            });
        }

        m.state(shutOutByPerson)
          /** A phone comes with an old code and is told that it no longer works. */
          .on(codeWasEntered, {
            to: [shutOutByPerson],
            handler: (e) => ({ emit: [sayCodeTooOld.create({ code: e.payload.code })] }),
          })
          /** The computer is started over, for this person or a new owner. */
          .on(startComputerOver, {
            to: [showingCode],
            handler: (e) => ({ state: showingCode.create({ code: e.payload.code }) }),
          });
      },
    }),
});
