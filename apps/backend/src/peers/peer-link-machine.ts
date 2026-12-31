/**
 * Where this phone stands with one peer: looking for their phone, trying to reach it, connected, or stuck, and then
 * why. Fed with each step the network tells of. It opens no connection itself.
 */
import { Actor, type Clock, event, machine, state } from "@mantaq/core";
import { withTimeout } from "@mantaq/sugar";
import type { PeerLink, PeerTrouble } from "@justus/core";

/** A try says how it ended well before this. Longer means that no try is under way: the network lets it wait. */
export const TRY_LIMIT_MS = 20_000;

interface LinkMemory {
  /** How the last try ended. Unset before the first, and once connected. */
  trouble?: PeerTrouble;
}

/** Their phone is there now, so "nobody has seen it" is no longer true. How a try ended still is. */
function triedBefore(memory: LinkMemory): LinkMemory {
  return memory.trouble === "notFound" ? {} : memory;
}

export interface PeerLinkOptions {
  /** Real time by default; a virtual clock in tests. */
  clock?: Clock;
}

/** The network is asked where their phone is. */
const looking = state("looking")();
/** Their phone was seen, and this phone tries to reach it. */
const trying = state("trying")();
/** A connection to their phone is open. */
const connected = state("connected")();
/** They cannot be reached now. The network is asked again by itself. */
const stuck = state("stuck")();

/** A search named their phone. */
export const phoneFound = event("phoneFound")();
/** A search ended, and nobody has seen their phone. */
export const phoneNotFound = event("phoneNotFound")();
/** This phone calls theirs. */
export const tryStarted = event("tryStarted")();
/** The call ended without a connection. */
export const tryFailed = event("tryFailed")<{
  /** @example "noAnswer" */
  trouble: PeerTrouble;
}>();
/** This phone gave the try up itself, or tried a phone that is not theirs. Either says nothing of theirs. */
export const tryDropped = event("tryDropped")();
/** A connection to them opened, whoever called. */
export const linkOpened = event("linkOpened")();
/** The last connection to them closed. */
export const linkClosed = event("linkClosed")();
/** Nothing was heard of a try for too long. */
const tryWentQuiet = event("tryWentQuiet")();

export const peerLinkMachine = machine("peerLink", {
  create: (options: PeerLinkOptions = {}) => {
    const { clock } = options;
    const start: LinkMemory = {};
    return Actor({
      inputs: [
        phoneFound,
        phoneNotFound,
        tryStarted,
        tryFailed,
        tryDropped,
        linkOpened,
        linkClosed,
      ],
      internal: [tryWentQuiet],
      outputs: [],
      states: [looking, trying, connected, stuck],
      initial: looking,
      clock,
      context: start,
      setup: (m) => {
        for (const apart of [looking, trying, stuck]) {
          m.state(apart)
            /** They are reached, whoever of the two phones called. What went wrong before is over. */
            .on(linkOpened, {
              to: [connected],
              handler: (_e, { context }) => {
                context.set({});
                return { state: connected };
              },
            })
            /** A try ended without a connection. */
            .on(tryFailed, {
              to: [stuck],
              handler: (e, { context }) => {
                context.set({ trouble: e.payload.trouble });
                return { state: stuck };
              },
            });
        }
        for (const idle of [looking, stuck]) {
          m.state(idle)
            /** Their phone is called. The trouble of the last try stays readable meanwhile. */
            .on(tryStarted, {
              to: [trying],
              handler: (_e, { context }) => {
                context.set(triedBefore(context.get()));
                return { state: trying };
              },
            })
            /** Nobody has seen their phone: newer than what the last try said. */
            .on(phoneNotFound, {
              to: [stuck],
              handler: (_e, { context }) => {
                context.set({ trouble: "notFound" });
                return { state: stuck };
              },
            });
        }
        m.state(looking)
          /** Their phone is there; the call follows. */
          .on(phoneFound, { to: [trying], handler: () => ({ state: trying }) });
        m.state(stuck)
          /** Only news for somebody nobody had seen: after a failed try the reason still holds until the next one. */
          .on(phoneFound, {
            to: [trying],
            handler: (_e, { context }) => {
              if (context.get().trouble !== "notFound") return {};
              context.set({});
              return { state: trying };
            },
          });
        for (const tried of [trying, stuck]) {
          m.state(tried)
            /** They are looked for again. */
            .on(tryDropped, {
              to: [looking],
              handler: (_e, { context }) => {
                context.set({});
                return { state: looking };
              },
            });
        }
        m.state(trying)
          /** Counts how long nothing is heard of the try. */
          .effect({
            name: "tryLimit",
            sends: [tryWentQuiet],
            fn: (input) => withTimeout(TRY_LIMIT_MS, { input, event: () => tryWentQuiet.create() }),
          })
          /** The phone is there, but no try ended: the network makes it wait. */
          .on(tryWentQuiet, {
            to: [stuck],
            handler: (_e, { context }) => {
              const { trouble = "mustWait" } = context.get();
              context.set({ trouble });
              return { state: stuck };
            },
          });
        m.state(connected)
          /** They are gone, and are looked for again. */
          .on(linkClosed, { to: [looking], handler: () => ({ state: looking }) });
      },
    });
  },
});

export type PeerLinkActor = ReturnType<typeof peerLinkMachine.create>;

/** What the page is told. A machine that stopped on an error knows of nobody, so it looks. */
export function linkOf(actor: PeerLinkActor): PeerLink {
  const { name } = actor.state;
  const { trouble } = actor.snapshot().context;
  switch (name) {
    case "connected":
      return { state: "connected" };
    case "stuck":
      return { state: "stuck", trouble: trouble ?? "unclear" };
    case "trying":
      return trouble === undefined ? { state: "trying" } : { state: "trying", trouble };
    default:
      return { state: "looking" };
  }
}
