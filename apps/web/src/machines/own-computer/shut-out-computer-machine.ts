import { Actor, event, machine, state } from "@mantaq/core";

/**
 * Design only, no app code runs it yet. The person's phone and one computer of
 * theirs: the phone can shut the computer out, and says yes or no when the
 * computer brings in a new phone. No album key changes: every phone in the
 * albums refuses the computer once it has heard, as after a Remove (ADR 0006).
 */

/** Settings › Your computers. */
const showingYourComputers = state("showingYourComputers")();
/** Settings › Your computers › this computer. */
const showingComputer = state("showingComputer")<{ computer: string }>();
/** The sheet says what shutting out does, and that photos already on the computer stay there until it connects. */
const confirmingShutOut = state("confirmingShutOut")<{ computer: string }>();
/** The computer brought in a new phone. The sheet asks if it is the person's, and says that a yes takes the albums off this phone. */
const askingAboutNewPhone = state("askingAboutNewPhone")<{ computer: string; newPhone: string }>();
/** The computer is shut out, but some phones have not heard it yet and can still give it photos. */
const tellingOtherPhones = state("tellingOtherPhones")<{ computer: string; phonesLeft: number }>();
/** Every phone in the albums refuses the computer. */
const everyPhoneRefuses = state("everyPhoneRefuses")<{ computer: string }>().final();
/** The new phone is the person's phone now. The albums are gone from this one. */
const movedToNewPhone = state("movedToNewPhone")().final();

/** The person taps a computer on the list. */
export const openComputer = event("openComputer")<{
  /** @example "Home Mac" */
  computer: string;
}>();
/** The person goes back to the list. */
export const closeComputer = event("closeComputer")();
/** The person taps "Remove computer". */
export const askToShutOut = event("askToShutOut")();
/** The person keeps the computer. */
export const keepComputer = event("keepComputer")();
/** The person confirms. `phonesLeft` is how many phones share an album with them. */
export const confirmShutOut = event("confirmShutOut")<{
  /** @example 3 */
  phonesLeft: number;
}>();
/** The computer brought in a new phone for this person. */
export const newPhoneAsked = event("newPhoneAsked")<{
  /** @example "Home Mac" */
  computer: string;
  /** @example "new phone" */
  newPhone: string;
}>();
/** The person says that the new phone is theirs. */
export const sayNewPhoneIsMine = event("sayNewPhoneIsMine")();
/** The person says that the new phone is not theirs. */
export const sayNewPhoneIsNotMine = event("sayNewPhoneIsNotMine")<{
  /** @example 3 */
  phonesLeft: number;
}>();
/** Another phone heard that the computer is shut out. */
export const phonesLeftToTell = event("phonesLeftToTell")<{
  /** @example 2 */
  phonesLeft: number;
}>();
/** The other phones waited for this one in vain, and follow the new phone. */
export const newPhoneTookOver = event("newPhoneTookOver")();

/** Tells the computer and every phone in the albums that this computer is the person's no more. */
export const shutOut = event("shutOut")<{ computer: string }>();
/** Tells every phone in the albums that the new phone is not the person's. */
export const refuseNewPhone = event("refuseNewPhone")<{ newPhone: string }>();
/** Tells every phone in the albums that the new phone is the person's. */
export const agreeToNewPhone = event("agreeToNewPhone")<{ newPhone: string }>();
/** Deletes the albums from this phone. */
export const deleteAlbumsOnOldPhone = event("deleteAlbumsOnOldPhone")();

export const shutOutComputerMachine = machine("shutOutComputer", {
  create: () =>
    Actor({
      inputs: [
        openComputer,
        closeComputer,
        askToShutOut,
        keepComputer,
        confirmShutOut,
        newPhoneAsked,
        sayNewPhoneIsMine,
        sayNewPhoneIsNotMine,
        phonesLeftToTell,
        newPhoneTookOver,
      ],
      outputs: [shutOut, refuseNewPhone, agreeToNewPhone, deleteAlbumsOnOldPhone],
      states: [
        showingYourComputers,
        showingComputer,
        confirmingShutOut,
        askingAboutNewPhone,
        tellingOtherPhones,
        everyPhoneRefuses,
        movedToNewPhone,
      ],
      initial: showingYourComputers,
      setup: (m) => {
        m.state(showingYourComputers)
          /** The computer's own page opens. */
          .on(openComputer, {
            to: [showingComputer],
            handler: (e) => ({ state: showingComputer.create(e.payload) }),
          });

        m.state(showingComputer)
          /** Back to the list. */
          .on(closeComputer, {
            to: [showingYourComputers],
            handler: () => ({ state: showingYourComputers }),
          })
          /** The sheet asks first. */
          .on(askToShutOut, {
            to: [confirmingShutOut],
            handler: (_e, { state: current }) => ({
              state: confirmingShutOut.create(current.payload),
            }),
          });

        m.state(confirmingShutOut)
          /** Nothing changes. */
          .on(keepComputer, {
            to: [showingComputer],
            handler: (_e, { state: current }) => ({
              state: showingComputer.create(current.payload),
            }),
          })
          /** The computer is shut out, and the other phones are told as they connect. */
          .on(confirmShutOut, {
            to: [tellingOtherPhones, everyPhoneRefuses],
            handler: (e, { state: current }) => {
              const { computer } = current.payload;
              const { phonesLeft } = e.payload;
              return {
                state:
                  phonesLeft > 0
                    ? tellingOtherPhones.create({ computer, phonesLeft })
                    : everyPhoneRefuses.create({ computer }),
                emit: [shutOut.create({ computer })],
              };
            },
          });

        for (const from of [showingYourComputers, showingComputer, confirmingShutOut]) {
          m.state(from)
            /** The computer brought in a new phone: this phone asks at once. */
            .on(newPhoneAsked, {
              to: [askingAboutNewPhone],
              handler: (e) => ({ state: askingAboutNewPhone.create(e.payload) }),
            });
        }

        for (const from of [
          showingYourComputers,
          showingComputer,
          confirmingShutOut,
          askingAboutNewPhone,
        ]) {
          m.state(from)
            /** This phone was off or silent for too long: the albums go from it. */
            .on(newPhoneTookOver, {
              to: [movedToNewPhone],
              handler: () => ({
                state: movedToNewPhone,
                emit: [deleteAlbumsOnOldPhone.create()],
              }),
            });
        }

        m.state(askingAboutNewPhone)
          /** Yes, it is theirs: the new phone takes over at once, and the albums go from this one. */
          .on(sayNewPhoneIsMine, {
            to: [movedToNewPhone],
            handler: (_e, { state: current }) => ({
              state: movedToNewPhone,
              emit: [
                agreeToNewPhone.create({ newPhone: current.payload.newPhone }),
                deleteAlbumsOnOldPhone.create(),
              ],
            }),
          })
          /** No: the new phone is refused, and the computer that brought it is shut out. */
          .on(sayNewPhoneIsNotMine, {
            to: [tellingOtherPhones, everyPhoneRefuses],
            handler: (e, { state: current }) => {
              const { computer, newPhone } = current.payload;
              const { phonesLeft } = e.payload;
              return {
                state:
                  phonesLeft > 0
                    ? tellingOtherPhones.create({ computer, phonesLeft })
                    : everyPhoneRefuses.create({ computer }),
                emit: [refuseNewPhone.create({ newPhone }), shutOut.create({ computer })],
              };
            },
          });

        m.state(tellingOtherPhones)
          /** One more phone heard it. At none left, nobody gives the computer anything. */
          .on(phonesLeftToTell, {
            to: [tellingOtherPhones, everyPhoneRefuses],
            handler: (e, { state: current }) => {
              const { computer } = current.payload;
              const { phonesLeft } = e.payload;
              return phonesLeft > 0
                ? { state: tellingOtherPhones.create({ computer, phonesLeft }) }
                : { state: everyPhoneRefuses.create({ computer }) };
            },
          });
      },
    }),
});
