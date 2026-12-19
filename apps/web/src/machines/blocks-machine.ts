import { Actor, event, state, type Snapshot, machine } from "@mantaq/core";
import type { Blocked } from "@justus/core";
import { gateway } from "../gateway";
import { runInvoke } from "./actor-utils";

/**
 * Block a person on this phone: their photos are hidden here and they cannot ask to join.
 * The blocked list is loaded once when the app starts; a failed write leaves it as it was.
 */

export type BlocksPort = Pick<typeof gateway.blocks, "list" | "add" | "remove">;

/** The blocked people, keyed by identity, with the name each had when blocked. */
type BlocksContext = { blocked: Record<string, string> };

/** The blocked list is being read from this device; nothing can be blocked yet. */
const loadingBlocks = state("loadingBlocks")();
/** The blocked list is known; a person can be blocked or unblocked. */
const blocksIdle = state("blocksIdle")();
/** A person is being written to the blocked list; the buttons wait. */
const savingBlock = state("savingBlock")<{ identity: string; name: string }>();
/** A person is being taken off the blocked list; the buttons wait. */
const removingBlock = state("removingBlock")<{ identity: string; name: string }>();

/** The person confirmed blocking someone. */
const block = event("BLOCK")<{ identity: string; name: string }>();
/** The person confirmed unblocking someone. */
const unblock = event("UNBLOCK")<{ identity: string }>();
/** The blocked list was read from this device. */
const loaded = event("BLOCKS_LOADED")<{ blocked: Blocked[] }>();
/** The blocked list could not be read. */
const loadFailed = event("BLOCKS_LOAD_FAILED")<{ message: string }>();
/** The person was written to the blocked list. */
const blocked = event("BLOCKED")<{ blocked: Blocked }>();
/** The person could not be written to the blocked list. */
const blockFailed = event("BLOCK_FAILED")<{ message: string }>();
/** The person was taken off the blocked list. */
const unblocked = event("UNBLOCKED")();
/** The person could not be taken off the blocked list. */
const unblockFailed = event("UNBLOCK_FAILED")<{ message: string }>();

/** A person could not be blocked, so the app can say so. */
const personNotBlocked = event("PERSON_NOT_BLOCKED")<{ name: string }>();
/** A person could not be unblocked, so the app can say so. */
const personNotUnblocked = event("PERSON_NOT_UNBLOCKED")<{ name: string }>();

const initialContext: BlocksContext = { blocked: {} };

/** The blocks port is injected so tests and the flow inspector can drive the machine. */
export const blocksMachine = machine("blocks", {
  create: (options: { port?: BlocksPort }) => {
    const { port = gateway.blocks } = options;
    return Actor({
      inputs: [block, unblock],
      internal: [loaded, loadFailed, blocked, blockFailed, unblocked, unblockFailed],
      outputs: [personNotBlocked, personNotUnblocked],
      states: [loadingBlocks, blocksIdle, savingBlock, removingBlock],
      initial: loadingBlocks,
      context: initialContext,
      setup: (m) => {
        m.state(loadingBlocks)
          /** The blocked list is read from this device; if that fails, nobody is shown as blocked. */
          .effect({
            name: "loadingBlocks",
            sends: [loaded, loadFailed],
            fn: ({ signal, emit }) =>
              runInvoke(
                signal,
                () => port.list(),
                (result) =>
                  emit(
                    loaded.create({
                      blocked: (result as { blocked: Blocked[] } | null)?.blocked ?? [],
                    }),
                  ),
                (message) => {
                  console.error("blocks: could not load", message);
                  emit(loadFailed.create({ message }));
                },
              ),
          })
          /** The blocked list is known. */
          .on(loaded, {
            to: [blocksIdle],
            handler: (e, opts) => {
              const found: Record<string, string> = {};
              for (const b of e.payload.blocked) found[b.identity] = b.name;
              opts.context.set({ blocked: found });
              return { state: blocksIdle };
            },
          })
          /** Reading failed: the app carries on with nobody blocked. */
          .on(loadFailed, {
            to: [blocksIdle],
            handler: () => ({ state: blocksIdle }),
          });
        m.state(blocksIdle)
          /** Blocking starts for anyone; blocking someone already blocked does nothing. */
          .on(block, {
            to: [savingBlock, blocksIdle],
            handler: (e, opts) => {
              const { identity, name } = e.payload;
              if (opts.context.get().blocked[identity] !== undefined) {
                return { state: blocksIdle };
              }
              return { state: savingBlock.create({ identity, name }) };
            },
          })
          /** Unblocking starts only for someone on the blocked list. */
          .on(unblock, {
            to: [removingBlock, blocksIdle],
            handler: (e, opts) => {
              const { identity } = e.payload;
              const name = opts.context.get().blocked[identity];
              if (name === undefined) return { state: blocksIdle };
              return { state: removingBlock.create({ identity, name }) };
            },
          });
        m.state(savingBlock)
          /** The person is written to this phone's blocked list; if that fails, the list stays as it was. */
          .effect({
            name: "savingBlock",
            sends: [blocked, blockFailed],
            fn: ({ signal, emit, state: current }) => {
              const { identity, name } = current.payload;
              return runInvoke(
                signal,
                () => port.add(identity, name),
                (result) =>
                  emit(
                    blocked.create({
                      blocked: (result as { blocked: Blocked } | null)?.blocked ?? {
                        identity,
                        name,
                        at: Date.now(),
                      },
                    }),
                  ),
                (message) => emit(blockFailed.create({ message })),
              );
            },
          })
          /** The person is on the list and is hidden here from now on. */
          .on(blocked, {
            to: [blocksIdle],
            handler: (e, opts) => {
              const ctx = opts.context.get();
              opts.context.set({
                blocked: { ...ctx.blocked, [e.payload.blocked.identity]: e.payload.blocked.name },
              });
              return { state: blocksIdle };
            },
          })
          /** Blocking failed: the list is unchanged and the app is told the name. */
          .on(blockFailed, {
            to: [blocksIdle],
            handler: (_e, opts) => ({
              state: blocksIdle,
              emit: [personNotBlocked.create({ name: opts.state.payload.name })],
            }),
          });
        m.state(removingBlock)
          /** The person is taken off this phone's blocked list. */
          .effect({
            name: "removingBlock",
            sends: [unblocked, unblockFailed],
            fn: ({ signal, emit, state: current }) =>
              runInvoke(
                signal,
                () => port.remove(current.payload.identity),
                () => emit(unblocked.create()),
                (message) => emit(unblockFailed.create({ message })),
              ),
          })
          /** The person is off the list; their photos come back on the next list. */
          .on(unblocked, {
            to: [blocksIdle],
            handler: (_e, opts) => {
              const rest = { ...opts.context.get().blocked };
              delete rest[opts.state.payload.identity];
              opts.context.set({ blocked: rest });
              return { state: blocksIdle };
            },
          })
          /** Unblocking failed: the person stays blocked and the app is told the name. */
          .on(unblockFailed, {
            to: [blocksIdle],
            handler: (_e, opts) => ({
              state: blocksIdle,
              emit: [personNotUnblocked.create({ name: opts.state.payload.name })],
            }),
          });
      },
    });
  },
});

export type BlocksState = "loadingBlocks" | "blocksIdle" | "savingBlock" | "removingBlock";

/** Whether this person is on the blocked list. */
export function isBlocked(snapshot: Snapshot<BlocksContext>, identity: string): boolean {
  return snapshot.context.blocked[identity] !== undefined;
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
  unblock: (identity: string) => blocksActor.send(unblock.create({ identity })),
};
