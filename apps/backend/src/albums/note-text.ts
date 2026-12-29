/** Reads a note off a drive so that one which did not arrive in time is never taken for one that is not there. */
import type { Drive } from "../ports/drive-store";

/** Same cap as the other peer records: peers control these bytes. */
const MAX_NOTE_BYTES = 1024 * 1024;

/** `[reason, null]`: nobody can tell yet whether the note is there. `[null, undefined]`: it is not. */
export type NoteText = [{ reason: string }, null] | [null, string | undefined];

export interface ReadNoteOptions {
  path: string;
  /** Without one the read waits as long as the drive takes. */
  timeoutMs?: number;
}

export async function readNoteText(drive: Drive, options: ReadNoteOptions): Promise<NoteText> {
  const { path, timeoutMs } = options;
  try {
    if (timeoutMs === undefined) return [null, await drive.readSmall(path, MAX_NOTE_BYTES)];
    const text = await drive.readSmall(path, MAX_NOTE_BYTES, { timeoutMs });
    if (text !== undefined) return [null, text];
    // Missing can also mean that it did not arrive in time: this throws then.
    const waited = { timeoutMs, older: false } as const;
    return [null, await drive.readSmall(path, MAX_NOTE_BYTES, waited)];
  } catch (thrown: unknown) {
    return [{ reason: thrown instanceof Error ? thrown.message : String(thrown) }, null];
  }
}
