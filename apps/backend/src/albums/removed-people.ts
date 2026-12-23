/**
 * The removed note: `/removed-people.json` on the album's drive lists the
 * people the Admin removed: their drive keys, and who they are when known.
 * A removed phone that finds its own key there turns the album read-only.
 */
import { isHexKey, isTextJSON } from "../membership/records";
import type { Drive } from "../ports/drive-store";
import type { LifecycleLog, NoteResult } from "./lifecycle";

export const DRIVE_PATH_REMOVED = "/removed-people.json";
/** Same cap as the other peer records: peers control these bytes. */
const MAX_NOTE_BYTES = 1024 * 1024;

function reasonOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/** The removed keys a note lists. Never throws; anything unreadable is "nobody removed". */
export function parseRemovedPeople(text: string | null): string[] {
  if (text === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  if (!isTextJSON(parsed) || Array.isArray(parsed)) return [];
  if (parsed.version !== 1 || !Array.isArray(parsed.keys)) return [];
  const keys = new Set<string>();
  for (const key of parsed.keys) {
    if (typeof key === "string" && isHexKey(key)) keys.add(key.toLowerCase());
  }
  return [...keys];
}

/** The removed keys on the album's drive; `[]` when there is no note or it cannot be read yet. */
export async function readRemovedPeople(
  drive: Drive,
  options: { log: LifecycleLog; timeoutMs?: number },
): Promise<string[]> {
  try {
    const text = await drive.readSmall(
      DRIVE_PATH_REMOVED,
      MAX_NOTE_BYTES,
      options.timeoutMs === undefined ? undefined : { timeoutMs: options.timeoutMs },
    );
    return parseRemovedPeople(text ?? null);
  } catch (thrown: unknown) {
    options.log("error", { where: "readRemovedPeople", err: reasonOf(thrown) });
    return [];
  }
}

/** One removed person: their drive key, who they are when this phone knew, and the counter of their signed "out" note. */
export interface RemovedPerson {
  key: string;
  identity?: string;
  counter?: number;
}

interface RemovedNote {
  keys: string[];
  people: RemovedPerson[];
}

/** The note as the Admin's phone changes it; undefined when the text is not a note, so it is never written over as if it were empty. */
function parseNote(text: string | null): RemovedNote | undefined {
  if (text === null) return { keys: [], people: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isTextJSON(parsed) || Array.isArray(parsed)) return undefined;
  if (parsed.version !== 1 || !Array.isArray(parsed.keys)) return undefined;
  const people: RemovedPerson[] = [];
  const listed: unknown[] = Array.isArray(parsed.people) ? parsed.people : [];
  for (const entry of listed) {
    if (!isTextJSON(entry) || Array.isArray(entry)) continue;
    if (typeof entry.key !== "string" || !isHexKey(entry.key)) continue;
    const identity =
      typeof entry.identity === "string" && isHexKey(entry.identity)
        ? { identity: entry.identity.toLowerCase() }
        : {};
    const isCounter = Number.isSafeInteger(entry.counter) && Number(entry.counter) > 0;
    const counter = isCounter ? { counter: Number(entry.counter) } : {};
    people.push({ key: entry.key.toLowerCase(), ...identity, ...counter });
  }
  return { keys: parseRemovedPeople(text), people };
}

/** Admin: reads the note to change it. Throws when it cannot be read or is not a note. */
async function readNote(drive: Drive): Promise<RemovedNote> {
  const text = await drive.readSmall(DRIVE_PATH_REMOVED, MAX_NOTE_BYTES);
  const note = parseNote(text ?? null);
  if (note === undefined) throw new Error("the list of removed people cannot be read");
  return note;
}

async function writeNote(drive: Drive, note: RemovedNote): Promise<void> {
  await drive.put(DRIVE_PATH_REMOVED, Buffer.from(JSON.stringify({ version: 1, ...note })));
}

interface ReadPeopleOptions {
  log: LifecycleLog;
}

/** Admin: who the note lists; nobody when it cannot be read. */
export async function removedPeopleIn(
  drive: Drive,
  options: ReadPeopleOptions,
): Promise<RemovedPerson[]> {
  try {
    return (await readNote(drive)).people;
  } catch (thrown: unknown) {
    options.log("error", { where: "removedPeopleIn", err: reasonOf(thrown) });
    return [];
  }
}

interface OutCounterOptions {
  key: string;
  identity: string;
  counter: number;
  log: LifecycleLog;
}

/** Admin: writes the counter of the signed "out" note beside `key`, with the identity it is about. Writes nothing for a key the note does not list. */
export async function noteOutCounter(
  drive: Drive,
  options: OutCounterOptions,
): Promise<NoteResult> {
  try {
    const { keys, people } = await readNote(drive);
    const key = options.key.toLowerCase();
    const { identity, counter } = options;
    const listed = people.find((person) => person.key === key);
    if (!keys.includes(key)) return [null, undefined];
    if (listed?.identity === identity && listed.counter === counter) return [null, undefined];
    const others = people.filter((person) => person.key !== key);
    await writeNote(drive, { keys, people: [...others, { key, identity, counter }] });
    return [null, undefined];
  } catch (thrown: unknown) {
    options.log("error", { where: "noteOutCounter", err: reasonOf(thrown) });
    return [{ reason: reasonOf(thrown) }, null];
  }
}

/** Admin: whether the note can be changed; an error when it cannot be read. Writes nothing. */
export async function checkRemovedPeople(
  drive: Drive,
  options: { log: LifecycleLog },
): Promise<NoteResult> {
  try {
    await readNote(drive);
    return [null, undefined];
  } catch (thrown: unknown) {
    options.log("error", { where: "checkRemovedPeople", err: reasonOf(thrown) });
    return [{ reason: reasonOf(thrown) }, null];
  }
}

/** Admin: adds `key`, and the identity behind it when known, to the note. Writes nothing when both are already listed, and never over a note it cannot read. */
export async function addRemovedPerson(
  drive: Drive,
  options: { key: string; identity?: string; log: LifecycleLog },
): Promise<NoteResult> {
  try {
    const { keys, people } = await readNote(drive);
    const key = options.key.toLowerCase();
    const listed = people.find((person) => person.key === key);
    const identity = options.identity?.toLowerCase() ?? listed?.identity;
    if (identity === undefined) options.log("removed.identityUnknown", { key: key.slice(0, 8) });
    if (keys.includes(key) && listed && listed.identity === identity) return [null, undefined];
    await writeNote(drive, {
      keys: [...new Set([...keys, key])],
      people: [
        ...people.filter((person) => person.key !== key),
        { ...listed, key, ...(identity === undefined ? {} : { identity }) },
      ],
    });
    return [null, undefined];
  } catch (thrown: unknown) {
    options.log("error", { where: "addRemovedPerson", err: reasonOf(thrown) });
    return [{ reason: reasonOf(thrown) }, null];
  }
}

/** Admin: takes a person let back in off the note: `key`, and every key listed with `identity`. */
export async function dropRemovedPerson(
  drive: Drive,
  options: { key: string; identity: string | undefined; log: LifecycleLog },
): Promise<NoteResult> {
  try {
    const { keys, people } = await readNote(drive);
    const identity = options.identity?.toLowerCase();
    const theirs = new Set([options.key.toLowerCase()]);
    for (const person of people) {
      if (identity !== undefined && person.identity === identity) theirs.add(person.key);
    }
    if (!keys.some((key) => theirs.has(key)) && !people.some(({ key }) => theirs.has(key))) {
      return [null, undefined];
    }
    await writeNote(drive, {
      keys: keys.filter((key) => !theirs.has(key)),
      people: people.filter(({ key }) => !theirs.has(key)),
    });
    return [null, undefined];
  } catch (thrown: unknown) {
    options.log("error", { where: "dropRemovedPerson", err: reasonOf(thrown) });
    return [{ reason: reasonOf(thrown) }, null];
  }
}
