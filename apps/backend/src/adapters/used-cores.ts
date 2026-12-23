/** What this needs of a Hypercore core. */
interface IdleCore {
  onidle: () => void;
  closing: unknown;
  hasSession(): boolean;
}

interface WatchedStore {
  /** Calls back for each core that the store opens, before anyone can use it. */
  watch(onCore: (core: IdleCore) => void): void;
}

/**
 * Corestore 7.12.0 closes a core some seconds after it was idle, and only a new `get` stops that. When a
 * peer asks for a core and a drive gets it before it is open, the core is idle for a moment between the
 * two: the stream is attached, the drive's session is not there yet. The mark then stays, and the store
 * drops the core under the open drive, which hears of no peer again. So look once more after the sessions
 * that waited for the core are there.
 */
export function keepUsedCoresOpen(store: WatchedStore): void {
  store.watch((core) => {
    const markIdle = core.onidle;
    core.onidle = () => {
      setImmediate(() => {
        if (!core.closing && !core.hasSession()) markIdle();
      });
    };
  });
}
