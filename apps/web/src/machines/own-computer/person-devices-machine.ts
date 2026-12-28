import { Actor, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";

/**
 * Design only, no app code runs it yet. How every other device in an album
 * treats the devices of one person. `personInAlbum` decides whether the person
 * is in; this says which of their devices get the album: their phone, and each
 * computer that shows their signature.
 */

/** Placeholder, not decided: how long a new phone waits for the old one to say no. */
export const OLD_PHONE_ANSWER_MS = 15 * 60_000;

/** Each device goes by its own key, shown here as a name. A computer that is started over has a new key. */
type Devices = { phone: string; computers: string[] };
/** A new phone that took over, because the old one said yes or stayed silent. After a silence, the old phone's no can still be heard. */
type Takeover = { oldPhone: string; newPhone: string; broughtBy: string };

/**
 * `shutOut`: computers that were shut out and phones that were refused. They count no more, also when they come again.
 * `takeovers`: every change of phone that still stands, oldest first. A yes does not clear it: the phone that says yes can itself be refused later.
 */
type PersonDevicesContext = { shutOut: string[]; takeovers: Takeover[] };

const nobodyShutOut: PersonDevicesContext = { shutOut: [], takeovers: [] };

/** The person is not in the album, so none of their devices gets it. */
const personNotInAlbum = state("personNotInAlbum")();
/** The person is in the album. Their phone and their computers get it. */
const givingAlbumToDevices = state("givingAlbumToDevices")<Devices>();
/** One of the computers brought in a new phone. Placeholder, not decided: the old phone has 15 minutes to say no, and then the new one takes its place. */
const waitingForOldPhone = state("waitingForOldPhone")<
  Devices & { newPhone: string; broughtBy: string }
>();
/** The person was removed, or left. None of their devices gets the album. */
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
  /** The person's phone that says it. @example "Anders's phone" */
  saidBy: string;
}>();
/** A computer of this person says that they have a new phone. It says so again at each connection until it has an answer. */
export const newPhoneShown = event("newPhoneShown")<{
  /** @example "new phone" */
  newPhone: string;
  /** @example "Home Mac" */
  broughtBy: string;
}>();
/** The old phone says that the new one is the person's. */
export const oldPhoneAgreed = event("oldPhoneAgreed")<{
  /** @example "new phone" */
  newPhone: string;
}>();
/** The old phone says that the new one is not the person's. It can be heard late, when some phones follow the new one already. */
export const oldPhoneRefused = event("oldPhoneRefused")<{
  /** @example "new phone" */
  newPhone: string;
}>();
/** The Admin removed the person, or the person left. */
export const personRemoved = event("personRemoved")();
/** The old phone did not answer in time. */
const oldPhoneStayedSilent = event("oldPhoneStayedSilent")();

/** From now on this device gets the album. */
export const startGiving = event("startGiving")<{ device: string }>();
/** From now on these devices get nothing of the album. */
export const stopGiving = event("stopGiving")<{ devices: string[] }>();
/** This phone is the person's phone now, and the Admin's when the person is the Admin. */
export const followNewPhone = event("followNewPhone")<{ phone: string }>();

type Memory = { get(): PersonDevicesContext; set(next: PersonDevicesContext): void };

interface ShutOutOptions {
  devices: string[];
}

/** Remembers these devices as shut out, next to the earlier ones. */
function shutOutToo(memory: Memory, options: ShutOutOptions) {
  const { devices } = options;
  const known = memory.get();
  memory.set({ ...known, shutOut: [...new Set([...known.shutOut, ...devices])] });
}

/** Remembers that a new phone took the place of an old one. */
function addTakeover(memory: Memory, takeover: Takeover) {
  const known = memory.get();
  memory.set({ ...known, takeovers: [...known.takeovers, takeover] });
}

interface TakeBackOptions {
  now: Devices;
  isRefused: (takeover: Takeover) => boolean;
}

/** Undoes the first takeover that is refused, and every one after it: the phone that said no is back. Nothing when none is. */
function takeBack(memory: Memory, options: TakeBackOptions) {
  const { now, isRefused } = options;
  const { takeovers } = memory.get();
  const first = takeovers.findIndex(isRefused);
  const refused = takeovers[first];
  if (refused === undefined) return undefined;
  const devices = [refused.newPhone, refused.broughtBy];
  shutOutToo(memory, { devices });
  memory.set({ ...memory.get(), takeovers: takeovers.slice(0, first) });
  const phone = refused.oldPhone;
  return {
    state: givingAlbumToDevices.create({
      phone,
      computers: now.computers.filter((computer) => computer !== refused.broughtBy),
    }),
    emit: [
      followNewPhone.create({ phone }),
      startGiving.create({ device: phone }),
      stopGiving.create({ devices: [...new Set([...devices, now.phone])] }),
    ],
  };
}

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
            /** The person is in: their phone gets the album. A phone that was refused does not. */
            .on(personLetIn, {
              to: [givingAlbumToDevices, from],
              handler: (e, { context }) => {
                const { phone } = e.payload;
                if (context.get().shutOut.includes(phone)) return {};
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
                shutOutToo(context, { devices: [e.payload.computer] });
                return {};
              },
            })
            /** A new phone is refused while the person is not in the album: that still counts when they join. */
            .on(oldPhoneRefused, {
              to: [from],
              handler: (e, { context }) => {
                shutOutToo(context, { devices: [e.payload.newPhone] });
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
          /** The person shut a computer out: it gets nothing more. When it had brought in a phone that took the place of the phone that says this, that new phone goes too. */
          .on(computerWasShutOut, {
            to: [givingAlbumToDevices],
            handler: (e, { state: current, context }) => {
              const { computer, saidBy } = e.payload;
              const { phone, computers } = current.payload;
              const back = takeBack(context, {
                now: current.payload,
                isRefused: (t) => t.broughtBy === computer && t.oldPhone === saidBy,
              });
              if (back !== undefined) return back;
              shutOutToo(context, { devices: [computer] });
              return {
                state: givingAlbumToDevices.create({
                  phone,
                  computers: computers.filter((c) => c !== computer),
                }),
                emit: [stopGiving.create({ devices: [computer] })],
              };
            },
          })
          /** A computer of this person brings in a new phone: the old one is asked first. A computer that is not theirs is not believed, and a new phone that was refused, or replaced by a newer one, is not asked about again. The phone they have already only hears once more that it counts. */
          .on(newPhoneShown, {
            to: [waitingForOldPhone, givingAlbumToDevices],
            handler: (e, { state: current, context }) => {
              const { newPhone, broughtBy } = e.payload;
              const isTheirs = current.payload.computers.includes(broughtBy);
              if (isTheirs && newPhone === current.payload.phone) {
                return { emit: [followNewPhone.create({ phone: newPhone })] };
              }
              const { shutOut, takeovers } = context.get();
              const wasReplaced = takeovers.some((t) => t.newPhone === newPhone);
              const isSettled = wasReplaced || shutOut.includes(newPhone);
              if (!isTheirs || isSettled) return {};
              return { state: waitingForOldPhone.create({ ...current.payload, ...e.payload }) };
            },
          })
          /** The old phone's no comes late, after its time was over here. A no always wins, so all phones end up with the same answer: the old phone is back, and the new one and its computer get nothing. */
          .on(oldPhoneRefused, {
            to: [givingAlbumToDevices],
            handler: (e, { state: current, context }) => {
              const { newPhone } = e.payload;
              const back = takeBack(context, {
                now: current.payload,
                isRefused: (t) => t.newPhone === newPhone,
              });
              if (back !== undefined) return back;
              if (newPhone !== current.payload.phone) shutOutToo(context, { devices: [newPhone] });
              return {};
            },
          });

        m.state(waitingForOldPhone)
          /** The old phone agrees: the new phone takes its place, and the old one gets nothing more. An answer about another phone changes nothing. */
          .on(oldPhoneAgreed, {
            to: [givingAlbumToDevices, waitingForOldPhone],
            handler: (e, { state: current, context }) => {
              const { phone, computers, newPhone, broughtBy } = current.payload;
              if (e.payload.newPhone !== newPhone) return {};
              addTakeover(context, { oldPhone: phone, newPhone, broughtBy });
              return {
                state: givingAlbumToDevices.create({ phone: newPhone, computers }),
                emit: [
                  followNewPhone.create({ phone: newPhone }),
                  stopGiving.create({ devices: [phone] }),
                ],
              };
            },
          })
          /** The old phone stays silent: the new phone takes its place, and the old one gets nothing more, unless a no of it is heard later. */
          .on(oldPhoneStayedSilent, {
            to: [givingAlbumToDevices],
            handler: (_e, { state: current, context }) => {
              const { phone, computers, newPhone, broughtBy } = current.payload;
              addTakeover(context, { oldPhone: phone, newPhone, broughtBy });
              return {
                state: givingAlbumToDevices.create({ phone: newPhone, computers }),
                emit: [
                  followNewPhone.create({ phone: newPhone }),
                  stopGiving.create({ devices: [phone] }),
                ],
              };
            },
          })
          /** The old phone says no: the new phone gets nothing, and the computer that brought it is shut out. A late no to the phone that asks now undoes everything after it. Any other no is only remembered. */
          .on(oldPhoneRefused, {
            to: [givingAlbumToDevices, waitingForOldPhone],
            handler: (e, { state: current, context }) => {
              const { phone, computers, newPhone, broughtBy } = current.payload;
              if (e.payload.newPhone !== newPhone) {
                const back = takeBack(context, {
                  now: current.payload,
                  isRefused: (t) => t.newPhone === e.payload.newPhone,
                });
                if (back !== undefined) return back;
                if (e.payload.newPhone !== phone) {
                  shutOutToo(context, { devices: [e.payload.newPhone] });
                }
                return {};
              }
              shutOutToo(context, { devices: [newPhone, broughtBy] });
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
              const { computer, saidBy } = e.payload;
              const { phone, newPhone, broughtBy } = current.payload;
              const back = takeBack(context, {
                now: current.payload,
                isRefused: (t) => t.broughtBy === computer && t.oldPhone === saidBy,
              });
              if (back !== undefined) return back;
              const computers = current.payload.computers.filter((c) => c !== computer);
              const devices = computer === broughtBy ? [newPhone, computer] : [computer];
              shutOutToo(context, { devices });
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
            /** The person was removed or left: their phone and every computer of theirs get nothing more. */
            .on(personRemoved, {
              to: [personOutOfAlbum],
              handler: (_e, { state: current, context }) => {
                const { phone, computers } = current.payload;
                context.set({ ...context.get(), takeovers: [] });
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
