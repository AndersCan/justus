/** A phone connected now and who it says it is. */
export interface Connection {
  conn: number;
  identity: string;
}

export interface FormatConnectionsDeps {
  connections(): Connection[];
  /** Who is behind a connection, proven with their key. */
  provenIdentity(conn: number): Promise<string | undefined>;
}

/** The connections whose identity is proven. */
export interface FormatConnections {
  /** Something about the connections or the album may be different: look again. */
  changed(): void;
  /** A message on this connection came with a proof. */
  proved(connection: Connection): void;
  of(identity: string): number[];
  /** Returns a stop function. */
  onChange(listener: () => void): () => void;
}

export function createFormatConnections(deps: FormatConnectionsDeps): FormatConnections {
  const proven = new Map<number, string>();
  const proving = new Set<number>();
  const listeners = new Set<() => void>();

  function tell(): void {
    for (const listener of [...listeners]) listener();
  }

  function isOpen(connection: Connection): boolean {
    const { conn, identity } = connection;
    return deps.connections().some((open) => open.conn === conn && open.identity === identity);
  }

  async function prove(conn: number): Promise<void> {
    if (proven.has(conn) || proving.has(conn)) return;
    proving.add(conn);
    const identity = await deps
      .provenIdentity(conn)
      .catch(() => undefined)
      .finally(() => proving.delete(conn));
    if (identity === undefined || !isOpen({ conn, identity })) return;
    proven.set(conn, identity);
    tell();
  }

  return {
    changed() {
      for (const [conn, identity] of proven) if (!isOpen({ conn, identity })) proven.delete(conn);
      for (const { conn } of deps.connections()) void prove(conn);
      tell();
    },
    proved(connection) {
      proven.set(connection.conn, connection.identity);
    },
    of: (identity) => [...proven].filter(([, one]) => one === identity).map(([conn]) => conn),
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
