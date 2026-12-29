/** Tells everybody connected what they may hear, once per connection, and again when it changed. */
import type { P2pLog } from "../p2p-log";

/** A burst of changes ends in one round of telling. */
export const TELL_SETTLE_MS = 300;
/** How long after a proof did not come it is looked for again. */
const PROVE_AGAIN_MS = 5_000;

export interface Connected {
  conn: number;
  identity: string;
}

/** One thing to tell. */
export type News<Message> = {
  /** What it is about: only the newest version of it is told. */
  about: string;
  version: string;
  message: Message;
};

interface ToOptions {
  identity: string;
}

export interface NewsTellerPorts<Message> {
  ownIdentity(): string;
  /** Every open connection of a peer this version talks with, and who they say they are. */
  connections(): Connected[];
  /** Who the other end of the connection proved to be. */
  provenIdentity(conn: number): Promise<string | undefined>;
  send(conn: number, message: Message): boolean;
  /** What the device at the other end may hear now. */
  newsFor(options: ToOptions): News<Message>[];
  /** Before each round. */
  beforeRound?(): void;
  log: P2pLog;
}

export interface NewsTeller {
  /** Somebody connected, or there is news, or who may hear it changed. Never throws. */
  mayTellMore(): void;
  close(): void;
}

export function createNewsTeller<Message>(ports: NewsTellerPorts<Message>): NewsTeller {
  /** By connection and what it is about, the version sent last. */
  const told = new Map<number, Map<string, string>>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  let isClosed = false;

  async function tell(peer: Connected): Promise<void> {
    const { conn, identity } = peer;
    if (ports.newsFor({ identity }).length === 0) return;
    const proven = await ports.provenIdentity(conn);
    if (isClosed) return;
    // While the connection stays open, nothing else may ask for another round.
    if (proven === undefined) again ??= setTimeout(tellAgain, PROVE_AGAIN_MS);
    if (proven !== identity) return;
    // The proof can take seconds: they can be removed by now.
    for (const { about, version, message } of ports.newsFor({ identity })) {
      const before = told.get(conn) ?? new Map<string, string>();
      if (before.get(about) === version) continue;
      if (ports.send(conn, message)) told.set(conn, before.set(about, version));
    }
  }

  function tellAgain(): void {
    again = undefined;
    mayTellMore();
  }

  function mayTellMore(): void {
    if (!isClosed) timer ??= setTimeout(tellAll, TELL_SETTLE_MS);
  }

  function tellAll(): void {
    timer = undefined;
    ports.beforeRound?.();
    const connected = ports.connections();
    const open = new Set(connected.map(({ conn }) => conn));
    for (const conn of told.keys()) {
      if (!open.has(conn)) told.delete(conn);
    }
    for (const peer of connected) {
      if (peer.identity === ports.ownIdentity()) continue;
      void tell(peer).catch((error: unknown) => {
        ports.log("error", { where: "news.tell", err: String(error) });
      });
    }
  }

  return {
    mayTellMore,
    close() {
      isClosed = true;
      clearTimeout(timer);
      clearTimeout(again);
    },
  };
}
