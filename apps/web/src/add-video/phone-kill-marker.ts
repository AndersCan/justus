import { type KillMarker, type MarkedVideo, parseMarkedVideos } from "./kill-marker";

/**
 * Longest note, in bytes. It is read together with the phone's other choices in one message, and
 * must leave them their room there. About 50 videos fit; the last ones past it are not named.
 */
export const MAX_NOTE_BYTES = 12 * 1024;

export interface PhoneKillMarkerOptions {
  /** The note of the last start. Rejects when it cannot be read. */
  read(): Promise<string | undefined>;
  /** Resolves once the phone has the note in a file. */
  save(note: string): Promise<unknown>;
}

/**
 * The phone apps serve the page from a new port at each start, so its storage is empty then: the
 * note is kept by the phone instead. One page is open at a time there, so there is one note.
 */
export function createPhoneKillMarker(options: PhoneKillMarkerOptions): KillMarker {
  let own: MarkedVideo[] = [];
  /** What the last start left. It stays in the note until it was reported. */
  let closed: MarkedVideo[] = [];
  /** Undefined after a failed save: what the phone holds then is not known. */
  let written: string | undefined;
  let lastSave = Promise.resolve();
  const isRead = readClosed();

  async function readClosed() {
    closed = parseMarkedVideos(await options.read().catch(() => undefined));
    written = toNote(closed);
  }

  async function save(note: string) {
    try {
      await options.save(note);
    } catch {
      // The videos are still added; the next change tries again.
      written = undefined;
    }
  }

  async function keep() {
    await isRead;
    const note = toNote([...closed, ...own]);
    if (note !== written) {
      written = note;
      lastSave = save(note);
    }
    await lastSave;
  }

  return {
    write(videos) {
      own = videos;
      return keep();
    },
    async reportClosed(report) {
      await isRead;
      if (closed.length === 0) {
        return;
      }
      try {
        await report(closed);
      } catch {
        // The videos stay in the note for the next start.
        return;
      }
      closed = [];
      await keep();
    },
  };
}

/** Empty when there is nothing to remember. */
function toNote(videos: MarkedVideo[]): string {
  const encoder = new TextEncoder();
  const entries: string[] = [];
  let bytes = "[]".length;
  for (const video of videos) {
    const entry = JSON.stringify(video);
    bytes += encoder.encode(entry).length + ",".length;
    if (bytes > MAX_NOTE_BYTES) {
      break;
    }
    entries.push(entry);
  }
  return entries.length === 0 ? "" : `[${entries.join(",")}]`;
}
