import type { Clock } from "@mantaq/core";
import { createGrowingPauses } from "../originals/growing-pauses";

/** A note that says somebody left, or that the album was deleted, by where it is read. */
export interface NotePlace {
  kind: "left" | "deleted";
  albumId: string;
  driveKey: string;
}

export interface UnreadNotesDeps {
  clock: Clock;
  look(place: NotePlace): void;
}

/** The notes that could not be read. Each is looked at again after a pause, for as long as it takes. */
export interface UnreadNotes {
  keep(place: NotePlace): void;
  has(place: NotePlace): boolean;
  drop(place: NotePlace): void;
  /** Looks at all of them at once, as when a phone connects: it can have what was missing. */
  lookNow(): void;
  close(): void;
}

function keyOf({ kind, albumId, driveKey }: NotePlace): string {
  return `${kind}/${albumId}/${driveKey}`;
}

export function createUnreadNotes(deps: UnreadNotesDeps): UnreadNotes {
  const places = new Map<string, NotePlace>();
  const pauses = createGrowingPauses({ clock: deps.clock, onOver: lookAt });

  function lookAt(key: string): void {
    const place = places.get(key);
    if (place) deps.look(place);
  }

  return {
    keep(place) {
      const key = keyOf(place);
      places.set(key, place);
      pauses.start(key);
    },
    has: (place) => places.has(keyOf(place)),
    drop(place) {
      const key = keyOf(place);
      places.delete(key);
      pauses.forget(key);
    },
    lookNow() {
      for (const key of [...places.keys()]) {
        pauses.forget(key);
        lookAt(key);
      }
    },
    close() {
      places.clear();
      pauses.close();
    },
  };
}
