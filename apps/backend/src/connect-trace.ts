import { startWork, type Work, type WorkDeps } from "./work.ts";

/** The phone at the other end, by its full hex key. Without one the connection has no try. */
interface ConnOpenedOptions {
  key: string | undefined;
}

/** The tries to reach phones: one {@link Work} for each, whose trace links the lines of that try. */
export type ConnectTraces = {
  /** The current try of that phone (full hex key), made if absent. */
  ofPeer(key: string): Work;
  /** The try a new dial belongs to: the current one, or a new one when a dial already has it. */
  dialStarted(key: string): Work;
  /** That try is over, so the phone's next find or dial starts a new one. */
  endTry(key: string, work: Work): void;
  /** The connection takes the phone's current try. */
  connOpened(conn: number, options: ConnOpenedOptions): void;
  /** The try the connection came from, or undefined. */
  ofConn(conn: number): Work | undefined;
  /** Forgets the connection, and ends the phone's try if it is still the same one. */
  connClosed(conn: number): void;
};

/**
 * A find and the dial after it are one try. A second dial to the same phone while the first is
 * under way is another try, and the end of one never ends the other.
 */
export function createConnectTraces(deps: WorkDeps): ConnectTraces {
  /** The phone's current try, and whether a dial has already taken it. */
  const current = new Map<string, { work: Work; dialed: boolean }>();
  /** Each open connection, with its phone and the try it opened with. */
  const conns = new Map<number, { key: string; work: Work }>();

  interface NewTryOptions {
    dialed: boolean;
  }

  function newTry(key: string, options: NewTryOptions): Work {
    const work = startWork("connect.try", deps);
    current.set(key, { work, dialed: options.dialed });
    return work;
  }

  function ofPeer(key: string): Work {
    return current.get(key)?.work ?? newTry(key, { dialed: false });
  }

  function endTry(key: string, work: Work) {
    if (current.get(key)?.work === work) current.delete(key);
  }

  return {
    ofPeer,
    dialStarted(key) {
      const entry = current.get(key);
      if (!entry || entry.dialed) return newTry(key, { dialed: true });
      entry.dialed = true;
      return entry.work;
    },
    endTry,
    connOpened(conn: number, options: ConnOpenedOptions) {
      const { key } = options;
      if (key !== undefined) conns.set(conn, { key, work: ofPeer(key) });
    },
    ofConn(conn) {
      return conns.get(conn)?.work;
    },
    connClosed(conn) {
      const opened = conns.get(conn);
      conns.delete(conn);
      if (opened) endTry(opened.key, opened.work);
    },
  };
}
