import type { CoreError, Either } from "@ekrooh/bare/core";

/** Whether a person may see our picture and we may keep theirs. */
export type Relation = "close" | "stranger" | "unknown";

/** The picture store, as sharing needs it. */
export type SharingStore = {
  own(): Uint8Array | undefined;
  setOwn(bytes: Uint8Array | undefined): Either<CoreError, boolean>;
  of(identity: string): Uint8Array | undefined;
  set(change: { identity: string; bytes: Uint8Array | undefined }): Either<CoreError, boolean>;
  identities(): readonly string[];
};

/** One picture message on a connection. `undefined` is the empty message: no picture. */
export type PictureMessage = { conn: number; picture: Uint8Array | undefined };

export interface PictureSharingOptions {
  store: SharingStore;
  relationOf(identity: string): Relation;
  send(message: PictureMessage): void;
  /** Called once per real change of a stored picture, after the state is updated. */
  onChanged(identity: string): void;
}

export interface ProvenOptions {
  conn: number;
  identity: string;
}

export interface ReceivedOptions {
  conn: number;
  picture: Uint8Array | undefined;
}

interface KeepOptions {
  identity: string;
  picture: Uint8Array | undefined;
}

interface Link {
  conn: number;
  identity: string;
  sent: boolean;
}

/** True when a store call succeeded and changed something. */
function changed(result: Either<CoreError, boolean>): boolean {
  return result[0] === null && result[1] === true;
}

/**
 * Who sees which picture. No I/O: the caller passes events in and performs the sends it is handed.
 * A person may have several connections; each is tracked on its own.
 */
export function createPictureSharing(options: PictureSharingOptions) {
  const { store, relationOf, send, onChanged } = options;
  const links = new Map<number, Link>();
  /** Relation last seen per connected identity; recheck compares against it. */
  const relations = new Map<string, Relation>();
  /**
   * Latest message from each connected person, in memory only. They send once, maybe before we
   * added them: a recheck that finds them close takes it from here.
   */
  const latest = new Map<string, { picture: Uint8Array | undefined }>();

  function linksOf(identity: string): Link[] {
    return [...links.values()].filter((link) => link.identity === identity);
  }

  function sendTo(link: Link, picture: Uint8Array | undefined): void {
    send({ conn: link.conn, picture });
    link.sent = picture !== undefined;
  }

  /** Stores or deletes a person's picture; true when that changed something. */
  function keep(options: KeepOptions): boolean {
    return changed(store.set({ identity: options.identity, bytes: options.picture }));
  }

  function proven(event: ProvenOptions): void {
    const link: Link = { conn: event.conn, identity: event.identity, sent: false };
    links.set(event.conn, link);
    const relation = relationOf(event.identity);
    relations.set(event.identity, relation);
    if (relation === "close") sendTo(link, store.own());
    // They may still keep ours from before, dropped while they were away.
    if (relation === "stranger") sendTo(link, undefined);
  }

  function received(event: ReceivedOptions): void {
    const link = links.get(event.conn);
    if (!link) return;
    const { identity } = link;
    latest.set(identity, { picture: event.picture });
    if (relationOf(identity) !== "close") return;
    if (keep({ identity, picture: event.picture })) onChanged(identity);
  }

  function closed(conn: number): void {
    const link = links.get(conn);
    if (!link) return;
    links.delete(conn);
    if (linksOf(link.identity).length === 0) {
      relations.delete(link.identity);
      latest.delete(link.identity);
    }
  }

  /** Nothing is sent when the picture could not be saved. */
  function setOwn(picture: Uint8Array | undefined): Either<CoreError, boolean> {
    const saved = store.setOwn(picture);
    if (saved[0] !== null) return saved;
    for (const link of links.values()) {
      if (relationOf(link.identity) === "close") sendTo(link, picture);
    }
    return saved;
  }

  function recheck(): void {
    const changedIdentities: string[] = [];
    const connected = new Set([...links.values()].map((link) => link.identity));

    for (const identity of connected) {
      const now = relationOf(identity);
      const before = relations.get(identity);
      relations.set(identity, now);

      if (now === "close" && before !== "close") {
        const pending = latest.get(identity);
        for (const link of linksOf(identity)) sendTo(link, store.own());
        if (pending && keep({ identity, picture: pending.picture }))
          changedIdentities.push(identity);
      } else if (now === "stranger") {
        if (before !== "stranger") {
          for (const link of linksOf(identity)) if (link.sent) sendTo(link, undefined);
        }
        if (keep({ identity, picture: undefined })) changedIdentities.push(identity);
      }
    }

    for (const identity of store.identities()) {
      if (connected.has(identity) || relationOf(identity) !== "stranger") continue;
      if (keep({ identity, picture: undefined })) changedIdentities.push(identity);
    }

    for (const identity of changedIdentities) onChanged(identity);
  }

  function all(): { identity: string; picture: Uint8Array }[] {
    return store.identities().flatMap((identity) => {
      const picture = store.of(identity);
      return picture ? [{ identity, picture }] : [];
    });
  }

  return { proven, received, closed, setOwn, recheck, all };
}
