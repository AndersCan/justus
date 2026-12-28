import type { JoinRequest } from "@justus/core";
import { heldBeforeLoad, type RequestsActor } from "../requests-machine";

/** This device's held Nos, so a reload inside the Undo window does not drop them. */
const KEY = "justus:held-declines";

/** Where the list is kept: this device's localStorage in the app, a fake in tests. */
export type DeclineStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What `keepHeldDeclines` reads besides the actor. */
export interface KeepHeldDeclinesOptions {
  store: DeclineStore;
  /** Sends one held No. Resolves once it has been sent or has failed; a failure brings its card back. */
  send: (request: JoinRequest) => Promise<void>;
}

/** The list `writeHeld` keeps. */
interface WriteHeldOptions {
  store: DeclineStore;
  held: JoinRequest[];
}

/** A stored entry is a held request: it has a folder, a requester key and the time it was asked. */
function isHeld(value: unknown): value is JoinRequest {
  // Object() reads a non-object (null, a number) as an empty entry, which has no key.
  const entry: Partial<Record<"folderId" | "requesterKey" | "requestedAt", unknown>> =
    Object(value);
  return (
    typeof entry.folderId === "string" &&
    typeof entry.requesterKey === "string" &&
    typeof entry.requestedAt === "number"
  );
}

/** The held Nos a previous load of this device left; none when the store is empty, unreadable or not a list. */
function readHeld(store: DeclineStore): JoinRequest[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isHeld) : [];
  } catch {
    return [];
  }
}

function writeHeld(options: WriteHeldOptions): void {
  const { store, held } = options;
  try {
    if (held.length === 0) store.removeItem(KEY);
    else store.setItem(KEY, JSON.stringify(held));
  } catch {
    // Storage unavailable: the hold stays in memory only.
  }
}

/** The same ask: same folder, same person, and the same ask time, so a newer ask from them is not the old one. */
function sameAsk(a: JoinRequest, b: JoinRequest): boolean {
  return (
    a.folderId === b.folderId &&
    a.requesterKey === b.requesterKey &&
    a.requestedAt === b.requestedAt
  );
}

/**
 * Keeps the Nos the Admin tapped in this device's storage. A reload inside the Undo window does not
 * undo them: on this load each one is sent once the inbox has loaded, unless its person has asked
 * again since, and then the old No is dropped and the new ask shows.
 */
export function keepHeldDeclines(actor: RequestsActor, options: KeepHeldDeclinesOptions): void {
  const { store, send } = options;
  const left = readHeld(store);
  const sent = new Set<JoinRequest>();
  for (const request of left) actor.send(heldBeforeLoad.create({ request }));
  writeHeld({ store, held: actor.snapshot().context.heldDeclines.map((h) => h.request) });

  actor.on("change", {
    fn: () => {
      const { heldDeclines, loadedOnce } = actor.snapshot().context;
      writeHeld({ store, held: heldDeclines.map((h) => h.request) });
      // Only the Nos a reload left are sent, and only once the inbox has been loaded.
      if (!loadedOnce) return;
      for (const request of left) {
        const stillHeld = heldDeclines.some((h) => sameAsk(h.request, request));
        if (sent.has(request) || !stillHeld) continue;
        sent.add(request);
        void send(request);
      }
    },
  });
}
