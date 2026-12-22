import { createKillMarker, type KillMarker, type MarkerStorage } from "./kill-marker";

/** A page of a browser: its marker, and its end. */
export interface FakePage {
  marker: KillMarker;
  close(): void;
}

/** Pages that share one storage and one set of locks, as the tabs of a browser do. */
export function fakeBrowser() {
  const stored = new Map<string, string>();
  const held = new Set<string>();
  const storage: MarkerStorage = {
    get length() {
      return stored.size;
    },
    key: (index) => [...stored.keys()][index] ?? null,
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => void stored.set(key, value),
    removeItem: (key) => void stored.delete(key),
  };
  let ids = 0;

  function openPage(): FakePage {
    const locks = lockManager(held);
    const marker = createKillMarker({
      getStorage: () => storage,
      locks: locks.manager,
      createId: () => `page-${++ids}`,
    });
    return { marker, close: locks.letGo };
  }

  return { stored, openPage };
}

type LockCallback = (lock: Lock | null) => unknown;

function lockManager(held: Set<string>) {
  const own = new Set<string>();
  async function request(name: string, ...rest: [LockCallback] | [LockOptions, LockCallback]) {
    const callback = rest.length === 1 ? rest[0] : rest[1];
    if (held.has(name)) {
      return callback(null);
    }
    held.add(name);
    own.add(name);
    try {
      return await callback({ name, mode: "exclusive" });
    } finally {
      held.delete(name);
    }
  }
  return {
    manager: { request } as Pick<LockManager, "request">,
    letGo() {
      for (const name of own) {
        held.delete(name);
      }
    },
  };
}
