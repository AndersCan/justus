import { Actor, event, machine, type Snapshot, state } from "@mantaq/core";
import type { Blocked } from "@justus/core";
import { gateway } from "../gateway";
import { askBackend } from "./actor-utils";

/**
 * Block a person on this phone: their photos are hidden here and they cannot join.
 * The blocked list is loaded once when the app starts; a failed write leaves it as it was.
 */

export type BlocksPort = Pick<typeof gateway.blocks, "list" | "add" | "remove">;

type BlocksContext = {
  /** The blocked people, keyed by identity, with the name each had when blocked. */
  blocked: Record<string, string>;
  /** The other phones each block covers, by the blocked identity. */
  otherPhones: Record<string, readonly string[]>;
};

/** The blocked list is being read from this device; nothing can be blocked yet. */
const loadingBlocks = state("loadingBlocks")();
/** The blocked list is known; a person can be blocked or unblocked. */
const blocksIdle = state("blocksIdle")();
/** A person is being put on the blocked list, or taken off it; the buttons wait. */
const savingBlock = state("savingBlock")<{ identity: string; name: string; isBlocked: boolean }>();

/** The person confirmed blocking someone. */
const block = event("BLOCK")<{ identity: string; name: string }>();
/** The person confirmed unblocking someone. */
const unblock = event("UNBLOCK")<{ identity: string }>();
/** A person's sheet opens: whose phones are whose can have changed since the list was read. */
const refresh = event("REFRESH_BLOCKS")();
/** The blocked list was read from this device. */
const loaded = event("BLOCKS_LOADED")<{ blocked: Blocked[] }>();
/** The blocked list could not be read. */
const loadFailed = event("BLOCKS_LOAD_FAILED")();
/** The person was put on the blocked list. */
const blocked = event("BLOCKED")<{ blocked: Blocked }>();
/** The person was taken off the blocked list. */
const unblocked = event("UNBLOCKED")();
/** The blocked list could not be changed. */
const saveFailed = event("BLOCK_SAVE_FAILED")();

/** A person could not be blocked, so the app can say so. */
const personNotBlocked = event("PERSON_NOT_BLOCKED")<{ name: string }>();
/** A person could not be unblocked, so the app can say so. */
const personNotUnblocked = event("PERSON_NOT_UNBLOCKED")<{ name: string }>();

const initialContext: BlocksContext = { blocked: {}, otherPhones: {} };

interface PersonOptions {
  identity: string;
}

/** The entries that block this person: under this identity, or another phone of theirs. */
function entriesOf(context: BlocksContext, options: PersonOptions): string[] {
  const { identity } = options;
  return Object.keys(context.blocked).filter((entry) => {
    return entry === identity || context.otherPhones[entry]?.includes(identity);
  });
}

/** The blocks port is injected so tests and the flow inspector can drive the machine. */
export const blocksMachine = machine("blocks", {
  create: (options: { port?: BlocksPort }) => {
    const { port = gateway.blocks } = options;
    return Actor({
      inputs: [block, unblock, refresh],
      internal: [loaded, loadFailed, blocked, unblocked, saveFailed],
      outputs: [personNotBlocked, personNotUnblocked],
      states: [loadingBlocks, blocksIdle, savingBlock],
      initial: loadingBlocks,
      context: initialContext,
      setup: (m) => {
        m.state(loadingBlocks)
          /** The blocked list is read from this device; if that fails, it stays as it was. */
          .effect({
            name: "loadingBlocks",
            sends: [loaded, loadFailed],
            fn: (input) =>
              askBackend(input, {
                ask: () => port.list(),
                done: (result) => loaded.create({ blocked: result?.blocked ?? [] }),
                failed: ({ message }) => {
                  console.error("blocks: could not load", message);
                  return loadFailed.create();
                },
              }),
          })
          /** The blocked list is known. */
          .on(loaded, {
            to: [blocksIdle],
            handler: (e, opts) => {
              const { blocked: found } = e.payload;
              opts.context.set({
                blocked: Object.fromEntries(found.map((each) => [each.identity, each.name])),
                otherPhones: Object.fromEntries(
                  found.map((each) => [each.identity, each.otherPhones ?? []]),
                ),
              });
              return { state: blocksIdle };
            },
          })
          /** Reading failed: the app carries on with the list it had, at the start with nobody blocked. */
          .on(loadFailed, {
            to: [blocksIdle],
            handler: () => ({ state: blocksIdle }),
          });
        m.state(blocksIdle)
          /** The list is read again. */
          .on(refresh, {
            to: [loadingBlocks],
            handler: () => ({ state: loadingBlocks }),
          })
          /** Blocking starts for anyone; blocking someone already blocked does nothing. */
          .on(block, {
            to: [savingBlock, blocksIdle],
            handler: (e, opts) => {
              const { identity, name } = e.payload;
              if (entriesOf(opts.context.get(), { identity }).length > 0) {
                return { state: blocksIdle };
              }
              return { state: savingBlock.create({ identity, name, isBlocked: true }) };
            },
          })
          /** Unblocking starts only for someone on the blocked list. */
          .on(unblock, {
            to: [savingBlock, blocksIdle],
            handler: (e, opts) => {
              const { identity } = e.payload;
              const context = opts.context.get();
              const [entry] = entriesOf(context, { identity });
              if (entry === undefined) return { state: blocksIdle };
              const name = context.blocked[entry] ?? "";
              return { state: savingBlock.create({ identity, name, isBlocked: false }) };
            },
          });
        m.state(savingBlock)
          /** This phone's blocked list is changed; if that fails, the list stays as it was. */
          .effect({
            name: "savingBlock",
            sends: [blocked, unblocked, saveFailed],
            fn: (input) => {
              const { identity, name, isBlocked: isBlocking } = input.state.payload;
              if (isBlocking) {
                return askBackend(input, {
                  ask: () => port.add(identity, name),
                  done: (result) =>
                    blocked.create({
                      blocked: result?.blocked ?? { identity, name, at: Date.now() },
                    }),
                  failed: () => saveFailed.create(),
                });
              }
              return askBackend(input, {
                ask: () => port.remove(identity),
                done: () => unblocked.create(),
                failed: () => saveFailed.create(),
              });
            },
          })
          /** The person is on the list and is hidden here from now on. */
          .on(blocked, {
            to: [blocksIdle],
            handler: (e, opts) => {
              const { blocked: known, otherPhones } = opts.context.get();
              const { identity, name, otherPhones: theirs = [] } = e.payload.blocked;
              opts.context.set({
                blocked: { ...known, [identity]: name },
                otherPhones: { ...otherPhones, [identity]: theirs },
              });
              return { state: blocksIdle };
            },
          })
          /** The person is off the list; their photos come back on the next list. */
          .on(unblocked, {
            to: [blocksIdle],
            handler: (_e, opts) => {
              const context = opts.context.get();
              const blockedNow = { ...context.blocked };
              for (const entry of entriesOf(context, opts.state.payload)) delete blockedNow[entry];
              opts.context.set({ ...context, blocked: blockedNow });
              return { state: blocksIdle };
            },
          })
          /** Saving failed: the list is unchanged and the app is told the name. */
          .on(saveFailed, {
            to: [blocksIdle],
            handler: (_e, { state: current }) => {
              const { name, isBlocked: isBlocking } = current.payload;
              const notSaved = isBlocking ? personNotBlocked : personNotUnblocked;
              return { state: blocksIdle, emit: [notSaved.create({ name })] };
            },
          });
      },
    });
  },
});

/** Whether this person is on the blocked list, by this or another phone of theirs. */
export function isBlocked(snapshot: Snapshot<BlocksContext>, identity: string): boolean {
  return entriesOf(snapshot.context, { identity }).length > 0;
}

/** The blocked people as rows, sorted by name; the Settings section is hidden when there are none. */
export function blockedPeople(
  blockedMap: Record<string, string>,
): { identity: string; name: string }[] {
  return Object.entries(blockedMap)
    .map(([identity, name]) => ({ identity, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const blocksActor = blocksMachine.create({});

export const blocks = {
  block: (identity: string, name: string) => blocksActor.send(block.create({ identity, name })),
  refresh: () => blocksActor.send(refresh.create()),
  unblock: (identity: string) => blocksActor.send(unblock.create({ identity })),
};
