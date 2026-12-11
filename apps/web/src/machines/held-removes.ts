import {
  type GalleryActor,
  galleryViewModel,
  holdRemove,
  photoKey,
  photoNotDeleted,
  remove,
  samePhoto,
} from "./gallery-machine";

/** This tab's held deletes, kept like the dev peer in `utils/peer.ts`. */
const KEY = "justus:held-removes";

type HeldRemove = { id: string; folderId?: string };

/** Where the list is kept: the tab's sessionStorage in the app, a fake in tests. */
export type HeldStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What `keepHeldRemoves` reads besides the actor. */
export interface KeepHeldOptions {
  store: HeldStore;
  /** A delete sent after the reload failed; its photo shows again. */
  onNotDeleted: (held: HeldRemove) => void;
}

function isHeld(value: unknown): value is HeldRemove {
  if (typeof value !== "object" || value === null || !("id" in value)) return false;
  const folderId = "folderId" in value ? value.folderId : undefined;
  return typeof value.id === "string" && (folderId === undefined || typeof folderId === "string");
}

/** The held deletes a previous load of this tab left; none when the store is empty, unreadable or not a list. */
function readHeld(store: HeldStore): HeldRemove[] {
  try {
    const parsed: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isHeld) : [];
  } catch {
    return [];
  }
}

/** The list `writeHeld` keeps. */
interface WriteHeldOptions {
  held: HeldRemove[];
}

function writeHeld(store: HeldStore, options: WriteHeldOptions): void {
  const { held } = options;
  try {
    if (held.length === 0) store.removeItem(KEY);
    else store.setItem(KEY, JSON.stringify(held));
  } catch {
    // Storage unavailable: the hold stays in memory only.
  }
}

/**
 * Keeps the gallery's held deletes in the tab's storage, so a reload inside the Undo window does not drop
 * them. The person never pressed Undo, so on this load the deletes a reload cut off are held again and sent,
 * one at a time, once the album is shown; the window ended at the reload.
 */
export function keepHeldRemoves(actor: GalleryActor, options: KeepHeldOptions): void {
  const { store } = options;
  const left = readHeld(store);
  const sent = new Set<string>();
  for (const held of left) actor.send(holdRemove.create(held));
  writeHeld(store, { held: actor.snapshot().context.heldRemoves });

  /** The next delete the reload cut off, sent when the album is shown and no other delete runs. */
  function sendNext(): void {
    const snapshot = actor.snapshot();
    if (!galleryViewModel(snapshot, null).settled || snapshot.context.pendingRemove) return;
    const { heldRemoves } = snapshot.context;
    const next = left.find(
      (held) => !sent.has(photoKey(held)) && heldRemoves.some((h) => samePhoto(h, held)),
    );
    if (next === undefined) return;
    sent.add(photoKey(next));
    actor.send(remove.create(next));
  }

  actor.on("change", {
    fn: () => {
      writeHeld(store, { held: actor.snapshot().context.heldRemoves });
      sendNext();
    },
  });
  actor.on("output", {
    fn: (event) => {
      if (!photoNotDeleted.is(event)) return;
      if (left.some((held) => samePhoto(held, event.payload))) options.onNotDeleted(event.payload);
    },
  });
}
