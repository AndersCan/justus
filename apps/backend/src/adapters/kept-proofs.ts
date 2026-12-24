/** What this needs of a Hypercore core's state. */
interface CoreState {
  mutex: Mutex;
  clear(...range: unknown[]): Promise<void>;
  createWriteBatch(): TreeBatch;
}

interface Mutex {
  lock(): Promise<void>;
  unlock(): void;
}

interface TreeBatch {
  deleteTreeNode(index: number): void;
  deleteTreeNodeRange(start: number, end: number): void;
}

interface WatchedCore {
  /** Null until the core has opened. */
  state: unknown;
}

interface WatchedStore {
  /** Calls back for each core that the store opens, before anyone can use it. */
  watch(onCore: (core: WatchedCore) => void): void;
}

function keepNodes(batch: TreeBatch): TreeBatch {
  batch.deleteTreeNode = () => {};
  batch.deleteTreeNodeRange = () => {};
  return batch;
}

function keepProofsOf(state: CoreState): void {
  const clear = state.clear.bind(state);
  const createWriteBatch = state.createWriteBatch.bind(state);
  let isClearing = false;
  state.createWriteBatch = () => {
    const batch = createWriteBatch();
    if (!isClearing) return batch;
    isClearing = false;
    return keepNodes(batch);
  };
  state.clear = (...range) => {
    const { mutex } = state;
    // `clear` takes the lock at once and makes its batch as soon as it has it, so the next batch after that is its own.
    state.mutex = {
      async lock() {
        await mutex.lock();
        isClearing = true;
      },
      unlock: () => mutex.unlock(),
    };
    const done = clear(...range);
    state.mutex = mutex;
    return done;
  };
}

/**
 * Hypercore's `clear` (11.40.5, and 11.43.2) also deletes the tree nodes over the cleared blocks. A phone
 * that was off, with a copy that ends inside them, then gets no proof for anything newer: it stays at its
 * old length for good and sees no photo added later. A node holds a hash and a size, nothing of a photo,
 * so they stay (#1418).
 */
export function keepProofs(store: WatchedStore): void {
  store.watch((core) => {
    let current = core.state;
    Object.defineProperty(core, "state", {
      configurable: true,
      enumerable: true,
      get: () => current,
      set(next: CoreState | null) {
        if (next && next !== current) keepProofsOf(next);
        current = next;
      },
    });
  });
}
