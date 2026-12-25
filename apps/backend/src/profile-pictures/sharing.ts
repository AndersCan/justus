import type { CoreError, Either } from "@ekrooh/bare/core";

/** Whether a person may see our picture and we may keep theirs. */
export type Relation = "close" | "stranger" | "unknown";

/** The picture store, as sharing needs it. `identities()` is the one addition: undefined when the store cannot list them. */
export type SharingStore = {
  own(): Uint8Array | undefined;
  setOwn(bytes: Uint8Array | undefined): Either<CoreError, boolean>;
  of(identity: string): Uint8Array | undefined;
  set(change: { identity: string; bytes: Uint8Array | undefined }): Either<CoreError, boolean>;
  identities(): readonly string[] | undefined;
};

/** One picture message on a connection. `undefined` is the empty message: no picture. */
export type PictureMessage = { conn: object; picture: Uint8Array | undefined };

export interface PictureSharingOptions {
  store: SharingStore;
  relationOf(identity: string): Relation;
  send(message: PictureMessage): void;
  /** Called once per real change of a stored picture, after the state is updated. */
  onChanged(identity: string): void;
}

export interface ProvenOptions {
  conn: object;
  identity: string;
}

export interface ReceivedOptions {
  conn: object;
  picture: Uint8Array | undefined;
}

interface Link {
  conn: object;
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
  const links = new Map<object, Link>();
  /** Relation last seen per connected identity; recheck compares against it. */
  const relations = new Map<string, Relation>();
  /** Latest picture from an identity whose relation was unknown, decided at the next recheck. */
  const held = new Map<string, Uint8Array>();

  function linksOf(identity: string): Link[] {
    return [...links.values()].filter((link) => link.identity === identity);
  }

  function sendTo(link: Link, picture: Uint8Array | undefined): void {
    send({ conn: link.conn, picture });
    link.sent = picture !== undefined;
  }

  function proven(event: ProvenOptions): void {
    const link: Link = { conn: event.conn, identity: event.identity, sent: false };
    links.set(event.conn, link);
    const relation = relationOf(event.identity);
    relations.set(event.identity, relation);
    if (relation === "close") sendTo(link, store.own());
  }

  function received(event: ReceivedOptions): void {
    const link = links.get(event.conn);
    if (!link) return;
    const relation = relationOf(link.identity);
    switch (relation) {
      case "close":
        if (changed(store.set({ identity: link.identity, bytes: event.picture }))) {
          onChanged(link.identity);
        }
        return;
      case "unknown":
        if (event.picture) held.set(link.identity, event.picture);
        else held.delete(link.identity);
        return;
      case "stranger":
        return;
      default:
        return relation satisfies never;
    }
  }

  function closed(conn: object): void {
    const link = links.get(conn);
    if (!link) return;
    links.delete(conn);
    if (linksOf(link.identity).length === 0) {
      relations.delete(link.identity);
      held.delete(link.identity);
    }
  }

  function setOwn(picture: Uint8Array | undefined): void {
    store.setOwn(picture);
    for (const link of links.values()) {
      if (relationOf(link.identity) === "close") sendTo(link, picture);
    }
  }

  function recheck(): void {
    const changedIdentities: string[] = [];
    const connected = new Set([...links.values()].map((link) => link.identity));

    for (const identity of connected) {
      const now = relationOf(identity);
      const before = relations.get(identity);
      relations.set(identity, now);

      if (now === "close" && before !== "close") {
        const pending = held.get(identity);
        held.delete(identity);
        for (const link of linksOf(identity)) sendTo(link, store.own());
        if (pending && changed(store.set({ identity, bytes: pending }))) {
          changedIdentities.push(identity);
        }
      } else if (now === "stranger") {
        held.delete(identity);
        if (before !== "stranger") {
          for (const link of linksOf(identity)) if (link.sent) sendTo(link, undefined);
        }
        if (changed(store.set({ identity, bytes: undefined }))) changedIdentities.push(identity);
      }
    }

    const listed = store.identities();
    if (listed !== undefined) {
      for (const identity of listed) {
        if (connected.has(identity) || relationOf(identity) !== "stranger") continue;
        if (changed(store.set({ identity, bytes: undefined }))) changedIdentities.push(identity);
      }
    }

    for (const identity of changedIdentities) onChanged(identity);
  }

  function all(): { identity: string; picture: Uint8Array }[] {
    const listed = store.identities() ?? [];
    return listed.flatMap((identity) => {
      const picture = store.of(identity);
      return picture ? [{ identity, picture }] : [];
    });
  }

  return { proven, received, closed, setOwn, recheck, all };
}
