import { Actor, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * Design only, no app code runs it yet. How every other phone in an album
 * treats the devices of one person. `personInAlbum` still decides whether the
 * person is in; this says which of their devices get the album: their phone,
 * and each computer that shows the person's signature. So a computer needs no
 * accept, and a Remove takes out all of them.
 */

/** Placeholder, not decided: how long a new phone waits for the old one to say no. */
export const OLD_PHONE_ANSWER_MS = 15 * 60_000;

/** Each device goes by its own key, shown here as a name. A computer that is started over has a new key. */
type Devices = { phone: string; computers: string[] };
/** Computers that were shut out, and new phones the old one refused. They count no more, also when they come again. A computer that is started over is a new one. */
type PersonDevicesContext = { shutOut: string[] };

const nobodyShutOut: PersonDevicesContext = { shutOut: [] };

/** The person is not in the album, so none of their devices gets it. */
const personNotInAlbum = state("personNotInAlbum")();
/** The person is in the album. Their phone and their computers get it. */
const givingAlbumToDevices = state("givingAlbumToDevices")<Devices>();
/** One of the computers brought in a new phone. Placeholder, not decided: the old phone has 15 minutes to say no, and then the new one takes its place. */
const waitingForOldPhone = state("waitingForOldPhone")<
  Devices & { newPhone: string; broughtBy: string }
>();
/** The person was removed. None of their devices gets the album. */
const personOutOfAlbum = state("personOutOfAlbum")();

/** The Admin accepted the person, who asked with this phone. */
export const personLetIn = event("personLetIn")<{
  /** @example "Anders's phone" */
  phone: string;
}>();
/** A computer asks for the album and shows the person's signature. */
export const computerShowedSignature = event("computerShowedSignature")<{
  /** @example "Home Mac" */
  computer: string;
}>();
/** The person's phone says that this computer is theirs no more. */
export const computerWasShutOut = event("computerWasShutOut")<{
  /** @example "Home Mac" */
  computer: string;
}>();
/** A computer of this person says that they have a new phone. */
export const newPhoneShown = event("newPhoneShown")<{
  /** @example "new phone" */
  newPhone: string;
  /** @example "Home Mac" */
  broughtBy: string;
}>();
/** The old phone says that the new one is the person's. */
export const oldPhoneAgreed = event("oldPhoneAgreed")();
/** The old phone says that the new one is not the person's. */
export const oldPhoneRefused = event("oldPhoneRefused")();
/** The Admin removed the person. */
export const personRemoved = event("personRemoved")();
/** The old phone did not answer in time. */
const oldPhoneStayedSilent = event("oldPhoneStayedSilent")();

/** From now on this device gets the album. */
export const startGiving = event("startGiving")<{ device: string }>();
/** From now on these devices get nothing of the album. */
export const stopGiving = event("stopGiving")<{ devices: string[] }>();
/** The new phone is the person's phone now, and the Admin's when the person is the Admin. */
export const followNewPhone = event("followNewPhone")<{ phone: string }>();

export const personDevicesMachine = machine("personDevices", {
  create: ({ clock }) =>
    Actor({
      clock,
      inputs: [
        personLetIn,
        computerShowedSignature,
        computerWasShutOut,
        newPhoneShown,
        oldPhoneAgreed,
        oldPhoneRefused,
        personRemoved,
      ],
      internal: [oldPhoneStayedSilent],
      outputs: [startGiving, stopGiving, followNewPhone],
      states: [personNotInAlbum, givingAlbumToDevices, waitingForOldPhone, personOutOfAlbum],
      initial: personNotInAlbum,
      context: nobodyShutOut,
      setup: (m) => {
        for (const from of [personNotInAlbum, personOutOfAlbum]) {
          m.state(from)
            /** The person is in: their phone gets the album. */
            .on(personLetIn, {
              to: [givingAlbumToDevices],
              handler: (e) => {
                const { phone } = e.payload;
                return {
                  state: givingAlbumToDevices.create({ phone, computers: [] }),
                  emit: [startGiving.create({ device: phone })],
                };
              },
            })
            /** A computer is shut out while the person is not in the album: that still counts when they join. */
            .on(computerWasShutOut, {
              to: [from],
              handler: (e, { context }) => {
                context.set({ shutOut: [...context.get().shutOut, e.payload.computer] });
                return {};
              },
            });
        }

        m.state(givingAlbumToDevices)
          /** A computer of this person gets the album too, and nobody is asked. One that was shut out gets nothing. */
          .on(computerShowedSignature, {
            to: [givingAlbumToDevices],
            handler: (e, { state: current, context }) => {
              const { computer } = e.payload;
              const { phone, computers } = current.payload;
              if (context.get().shutOut.includes(computer) || computers.includes(computer)) {
                return {};
              }
              return {
                state: givingAlbumToDevices.create({ phone, computers: [...computers, computer] }),
                emit: [startGiving.create({ device: computer })],
              };
            },
          })
          /** The person shut a computer out: it gets nothing more. */
          .on(computerWasShutOut, {
            to: [givingAlbumToDevices],
            handler: (e, { state: current, context }) => {
              const { computer } = e.payload;
              const { phone, computers } = current.payload;
              context.set({ shutOut: [...context.get().shutOut, computer] });
              return {
                state: givingAlbumToDevices.create({
                  phone,
                  computers: computers.filter((c) => c !== computer),
                }),
                emit: [stopGiving.create({ devices: [computer] })],
              };
            },
          })
          /** A computer of this person brings in a new phone: the old one is asked first. A computer that is not theirs is not believed, and a phone that was refused is not asked about again. */
          .on(newPhoneShown, {
            to: [waitingForOldPhone, givingAlbumToDevices],
            handler: (e, { state: current, context }) => {
              const { newPhone, broughtBy } = e.payload;
              const isTheirs = current.payload.computers.includes(broughtBy);
              if (!isTheirs || context.get().shutOut.includes(newPhone)) return {};
              return { state: waitingForOldPhone.create({ ...current.payload, ...e.payload }) };
            },
          });

        for (const answer of [oldPhoneAgreed, oldPhoneStayedSilent]) {
          m.state(waitingForOldPhone)
            /** The old phone agrees or stays silent: the new phone takes its place, and the old one gets nothing more. */
            .on(answer, {
              to: [givingAlbumToDevices],
              handler: (_e, { state: current }) => {
                const { phone, computers, newPhone } = current.payload;
                return {
                  state: givingAlbumToDevices.create({ phone: newPhone, computers }),
                  emit: [
                    followNewPhone.create({ phone: newPhone }),
                    stopGiving.create({ devices: [phone] }),
                  ],
                };
              },
            });
        }

        m.state(waitingForOldPhone)
          /** The old phone says no: the new phone gets nothing, and the computer that brought it is shut out. */
          .on(oldPhoneRefused, {
            to: [givingAlbumToDevices],
            handler: (_e, { state: current, context }) => {
              const { phone, computers, newPhone, broughtBy } = current.payload;
              context.set({ shutOut: [...context.get().shutOut, newPhone, broughtBy] });
              return {
                state: givingAlbumToDevices.create({
                  phone,
                  computers: computers.filter((c) => c !== broughtBy),
                }),
                emit: [stopGiving.create({ devices: [newPhone, broughtBy] })],
              };
            },
          })
          /** Another computer of this person shows the signature meanwhile. It gets the album, and the wait starts again. One that was shut out gets nothing. */
          .on(computerShowedSignature, {
            to: [waitingForOldPhone],
            handler: (e, { state: current, context }) => {
              const { computer } = e.payload;
              const { computers } = current.payload;
              if (context.get().shutOut.includes(computer) || computers.includes(computer)) {
                return {};
              }
              return {
                state: waitingForOldPhone.create({
                  ...current.payload,
                  computers: [...computers, computer],
                }),
                emit: [startGiving.create({ device: computer })],
              };
            },
          })
          /** The old phone shuts a computer out meanwhile. When it is the one that brought the new phone, that is a no to both. Otherwise the wait starts again without it. */
          .on(computerWasShutOut, {
            to: [givingAlbumToDevices, waitingForOldPhone],
            handler: (e, { state: current, context }) => {
              const { computer } = e.payload;
              const { phone, newPhone, broughtBy } = current.payload;
              const computers = current.payload.computers.filter((c) => c !== computer);
              const devices = computer === broughtBy ? [newPhone, computer] : [computer];
              context.set({ shutOut: [...context.get().shutOut, ...devices] });
              return {
                state:
                  computer === broughtBy
                    ? givingAlbumToDevices.create({ phone, computers })
                    : waitingForOldPhone.create({ phone, computers, newPhone, broughtBy }),
                emit: [stopGiving.create({ devices })],
              };
            },
          })
          /** Gives the old phone time to say no. */
          .effect({
            name: "oldPhoneTime",
            sends: [oldPhoneStayedSilent],
            fn: (input) =>
              withTimeout(OLD_PHONE_ANSWER_MS, {
                input,
                event: () => oldPhoneStayedSilent.create(),
              }),
          });

        for (const from of [givingAlbumToDevices, waitingForOldPhone]) {
          m.state(from)
            /** The Admin removed the person: their phone and every computer of theirs get nothing more. */
            .on(personRemoved, {
              to: [personOutOfAlbum],
              handler: (_e, { state: current }) => {
                const { phone, computers } = current.payload;
                return {
                  state: personOutOfAlbum,
                  emit: [stopGiving.create({ devices: [phone, ...computers] })],
                };
              },
            });
        }
      },
    }),
});
