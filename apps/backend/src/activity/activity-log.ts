/**
 * What a person's computer did for them, in day buckets and a short list of the latest. Pure: every change gives a
 * new value. The file with it is this computer's own, and can be deleted: it then starts to count again.
 */
import { isTextJSON, parseAll } from "../membership/records";

export const DAY_MS = 24 * 60 * 60_000;
/** Today counts as one. */
export const DAYS_KEPT = 30;
/** More than show, as what was sent can turn out too little to show. */
export const LATEST_KEPT = 20;
/** People counted by themselves on one day; the bytes of any more are counted under `SOMEBODY`. */
export const MOST_PEOPLE_A_DAY = 100;
export const SOMEBODY = "";
/** What follows the same thing within this time makes it larger, instead of a new line. */
export const SAME_MS = 60 * 60_000;

/** `album` is its id; `person` an identity in lower-case hex. */
export type Happening =
  | { kind: "saved"; album: string; count: number }
  | { kind: "sent"; album: string; person: string; bytes: number }
  /** `name`: what they call themselves in the request. */
  | { kind: "asked"; album: string; person: string; name: string };

/** `at` is the time of its last part. */
export type LatestEntry = Happening & { at: number };

export interface DayCount {
  /** Whole days since 1970, UTC. */
  day: number;
  saved: number;
  /** Everybody who asked to join, each once. */
  asked: readonly string[];
  /** Bytes by person. */
  sent: Readonly<Record<string, number>>;
}

export interface ActivityLog {
  /** The person it was done for; "" when it counts for nobody. */
  owner: string;
  /** When it began to count (ms). */
  since: number;
  /** One per day with something in it, the oldest first. A day can be later than now, when the clock was wrong. */
  days: readonly DayCount[];
  /** The newest first. */
  latest: readonly LatestEntry[];
}

export const NO_ACTIVITY: ActivityLog = { owner: "", since: 0, days: [], latest: [] };

export interface ActivityTotals {
  saved: number;
  /** People, each once. */
  asked: number;
  /** Bytes by person, `SOMEBODY` included. */
  sent: ReadonlyMap<string, number>;
}

interface NowOptions {
  now: number;
}

/**
 * What shows of the log now: nothing from `DAYS_KEPT` or more days ago, or from later than now. That stays in the
 * file: a computer can start with a wrong clock, and set it right a moment later.
 */
export function currentLog(log: ActivityLog, options: NowOptions): ActivityLog {
  const { now } = options;
  return {
    owner: log.owner,
    since: Math.min(log.since, now),
    days: log.days.filter((count) => isDayKept(count.day, options)),
    latest: log.latest.filter(
      (entry) => entry.at <= now && isDayKept(dayNumberOf(entry.at), options),
    ),
  };
}

/** Whether it counts all of the days that show, or began later. */
export function isWholeSpan(log: ActivityLog, options: NowOptions): boolean {
  return dayNumberOf(options.now) - dayNumberOf(log.since) >= DAYS_KEPT;
}

function dayNumberOf(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

function isDayKept(day: number, options: NowOptions): boolean {
  const today = dayNumberOf(options.now);
  return day <= today && today - day < DAYS_KEPT;
}

/**
 * The log with one more thing done. What follows the same thing within `SAME_MS` makes its entry larger; a request to
 * join always gets its own.
 */
export function withHappening(log: ActivityLog, options: WithHappeningOptions): ActivityLog {
  const { happening, now } = options;
  const today = dayNumberOf(now);
  const found = log.days.find(({ day }) => day === today);
  const counted = grownDay(found ?? { day: today, saved: 0, asked: [], sent: {} }, happening);
  const others = log.days.filter(({ day }) => day !== today);
  const days = [...others, counted].sort((one, other) => one.day - other.day);
  return {
    ...log,
    days: days.slice(-DAYS_KEPT),
    latest: withLatest(log.latest, { happening, now }),
  };
}

interface WithHappeningOptions {
  happening: Happening;
  now: number;
}

function grownDay(day: DayCount, happening: Happening): DayCount {
  if (happening.kind === "saved") return { ...day, saved: day.saved + happening.count };
  if (happening.kind === "asked") return { ...day, asked: withPerson(day.asked, happening) };
  const person = countedAs(day.sent, { person: happening.person });
  const bytes = (day.sent[person] ?? 0) + happening.bytes;
  return { ...day, sent: { ...day.sent, [person]: bytes } };
}

function withPerson(people: readonly string[], options: CountedAsOptions): readonly string[] {
  const { person } = options;
  const isCounted = people.includes(person) || people.length >= MOST_PEOPLE_A_DAY;
  return isCounted ? people : [...people, person];
}

interface CountedAsOptions {
  person: string;
}

function countedAs(sent: Readonly<Record<string, number>>, options: CountedAsOptions): string {
  if (Object.hasOwn(sent, options.person)) return options.person;
  if (Object.keys(sent).length < MOST_PEOPLE_A_DAY) return options.person;
  return SOMEBODY;
}

function withLatest(
  latest: readonly LatestEntry[],
  options: WithHappeningOptions,
): readonly LatestEntry[] {
  const { happening, now } = options;
  const same = latest.find((entry) => isSameThing(entry, options));
  if (same === undefined) return [{ ...happening, at: now }, ...latest].slice(0, LATEST_KEPT);
  return [grownEntry(same, options), ...latest.filter((entry) => entry !== same)];
}

function isSameThing(entry: LatestEntry, options: WithHappeningOptions): boolean {
  const { happening, now } = options;
  if (happening.kind === "asked" || Math.abs(now - entry.at) > SAME_MS) return false;
  if (entry.kind !== happening.kind || entry.album !== happening.album) return false;
  if (happening.kind === "saved") return true;
  return entry.kind === "sent" && entry.person === happening.person;
}

function grownEntry(entry: LatestEntry, options: WithHappeningOptions): LatestEntry {
  const { happening, now } = options;
  if (entry.kind === "saved" && happening.kind === "saved") {
    return { ...entry, count: entry.count + happening.count, at: now };
  }
  if (entry.kind === "sent" && happening.kind === "sent") {
    return { ...entry, bytes: entry.bytes + happening.bytes, at: now };
  }
  return { ...entry, at: now };
}

/** The sums over the days that count now. */
export function totalsOfLog(log: ActivityLog, options: NowOptions): ActivityTotals {
  const current = currentLog(log, options);
  let saved = 0;
  const asked = new Set<string>();
  const sent = new Map<string, number>();
  for (const day of current.days) {
    saved += day.saved;
    for (const person of day.asked) asked.add(person);
    for (const [person, bytes] of Object.entries(day.sent)) {
      sent.set(person, (sent.get(person) ?? 0) + bytes);
    }
  }
  return { saved, asked: asked.size, sent };
}

export function activityToJson(log: ActivityLog): unknown {
  return { version: 1, ...log };
}

/** The log in the parsed file; undefined when any part is not as this version writes it, as half of it would give a wrong number. */
export function activityFromJson(parsed: unknown): ActivityLog | undefined {
  if (!isTextJSON(parsed) || parsed.version !== 1) return undefined;
  const { owner, since, days, latest } = parsed;
  if (typeof owner !== "string") return undefined;
  if (!isAmount(since)) return undefined;
  const readDays = parseAll(days, { most: DAYS_KEPT, read: readDay });
  const readLatest = parseAll(latest, { most: LATEST_KEPT, read: readEntry });
  if (readDays === undefined || readLatest === undefined) return undefined;
  return { owner, since, days: readDays, latest: readLatest };
}

function isAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isWhole(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isPeople(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((person) => typeof person === "string");
}

interface Fields {
  [field: string]: unknown;
}

function readDay(raw: Fields): DayCount | undefined {
  const { day, saved, asked, sent } = raw;
  if (!isWhole(day)) return undefined;
  if (!isAmount(saved) || !isPeople(asked) || !isTextJSON(sent)) return undefined;
  const bytes: Record<string, number> = {};
  for (const [person, amount] of Object.entries(sent)) {
    if (!isAmount(amount)) return undefined;
    bytes[person] = amount;
  }
  return { day, saved, asked, sent: bytes };
}

function readEntry(raw: Fields): LatestEntry | undefined {
  const { kind, album, person, name, count, bytes, at } = raw;
  if (typeof album !== "string" || !isAmount(at)) return undefined;
  switch (kind) {
    case "saved":
      if (!isAmount(count)) return undefined;
      return { kind, album, count, at };
    case "sent":
      if (typeof person !== "string" || !isAmount(bytes)) return undefined;
      return { kind, album, person, bytes, at };
    case "asked":
      if (typeof person !== "string" || typeof name !== "string") return undefined;
      return { kind, album, person, name, at };
    default:
      return undefined;
  }
}
