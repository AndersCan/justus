/**
 * Trace ids for the connection log: one id links the lines of one try to reach one phone
 * (`lookup.peer`, `connect.*`, and the `conn.*` lines of the connection that try opened).
 * A phone's trace is current from its next find or dial until that dial fails or closes;
 * a connection keeps the trace it opened with until it closes.
 */
export function createConnectTraces(newId: () => string) {
  /** Full hex key of a phone -> its current trace. */
  const byPeer = new Map<string, string>();
  /** Connection id -> the trace it carries. */
  const byConn = new Map<number, string>();

  /** The current trace of that phone, made if absent. */
  function ofPeer(key: string): string {
    let trace = byPeer.get(key);
    if (trace === undefined) {
      trace = newId();
      byPeer.set(key, trace);
    }
    return trace;
  }

  return {
    ofPeer,

    /** Forgets the phone's current trace, so its next find or dial starts a new one. */
    endTry(key: string): void {
      byPeer.delete(key);
    },

    /** The connection takes the phone's current trace, so one without a dial gets a new one. No key, no trace. */
    connOpened(conn: number, key: string | undefined): void {
      if (key === undefined) return;
      byConn.set(conn, ofPeer(key));
    },

    /** The connection's trace, or undefined. */
    ofConn(conn: number): string | undefined {
      return byConn.get(conn);
    },

    /** Forgets the connection's trace, and the phone's too if it is still that same trace. */
    connClosed(conn: number, key: string | undefined): void {
      const trace = byConn.get(conn);
      byConn.delete(conn);
      if (key !== undefined && trace !== undefined && byPeer.get(key) === trace) {
        byPeer.delete(key);
      }
    },
  };
}

export type ConnectTraces = ReturnType<typeof createConnectTraces>;
