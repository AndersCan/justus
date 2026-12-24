/** Where everybody stands in one album: each person's machine, run on what this phone did, read or heard. */
import { isHexKey, isTextJSON } from "../membership/records";
import {
  NOBODY,
  parseStanding,
  type PersonActor,
  personInAlbumMachine,
  type Standing,
  standingOf,
} from "./person-in-album-machine";

/**
 * The most people this phone keeps word of in one album, removed ones too. The Admin's app writes the lists and
 * signs the notes, and a changed one could fill this phone with people it made up. Whoever comes after is unknown,
 * so they get nothing.
 */
export const MAX_KNOWN_PEOPLE = 2_000;

/** By identity, lower-case hex. Somebody missing is unknown. */
export type Standings = Readonly<Record<string, Standing>>;

export type PersonNews = Parameters<PersonActor["send"]>[0];

export interface TellOptions {
  identity: string;
  news: PersonNews;
}

/** Where one person stands after the news; undefined when that changed nothing. */
function standingAfter(before: Standing | undefined, news: PersonNews): Standing | undefined {
  const start = before ?? NOBODY;
  const actor = personInAlbumMachine.create({ start });
  actor.send(news);
  const after = standingOf(actor);
  return JSON.stringify(after) === JSON.stringify(start) ? undefined : after;
}

/** `standings` after one person's machine took the news. The same object when that changed nothing. */
export function tellPerson(standings: Standings, options: TellOptions): Standings {
  const { identity, news } = options;
  const after = standingAfter(standings[identity], news);
  return after === undefined ? standings : { ...standings, [identity]: after };
}

export interface ListsNews {
  /** Who holds a drive on the lists now. */
  listed: ReadonlySet<string>;
  /** Who is on the removed list, with the counter of the "out" note behind the entry when it names one. */
  removed: ReadonlyMap<string, number | undefined>;
  /** The lists name a drive whose holder is not known, or are not the newest: nobody is missing for sure. */
  isSomebodyUnknown: boolean;
}

/** What the lists say about one person; undefined when they do not say. */
function newsAbout(identity: string, news: ListsNews): PersonNews | undefined {
  const { listed, removed, isSomebodyUnknown } = news;
  if (removed.has(identity)) {
    const counter = removed.get(identity);
    const payload = { says: "removed", ...(counter !== undefined && { counter }) } as const;
    return { type: "listsRead", payload };
  }
  if (listed.has(identity)) return { type: "listsRead", payload: { says: "listed" } };
  return isSomebodyUnknown ? undefined : { type: "listsRead", payload: { says: "absent" } };
}

/** Tells everybody's machine what the lists say about them. The same object when that changed nothing. */
export function tellLists(standings: Standings, news: ListsNews): Standings {
  const known = Object.keys(standings);
  const people = [...new Set([...known, ...news.listed, ...news.removed.keys()])];
  const kept = people.slice(0, Math.max(MAX_KNOWN_PEOPLE, known.length));
  const changed = kept.flatMap((identity) => {
    const about = newsAbout(identity, news);
    const after = about && standingAfter(standings[identity], about);
    return after === undefined ? [] : [[identity, after] as const];
  });
  return changed.length === 0 ? standings : { ...standings, ...Object.fromEntries(changed) };
}

/** For an album that now counts its notes from the start again. */
export function withoutCounters(standings: Standings): Standings {
  return Object.fromEntries(
    Object.entries(standings).map(([identity, one]) => [identity, { ...one, counter: 0 }]),
  );
}

/** Undefined for an album from before standings were saved. Entries that are damaged are left out. */
export function parseStandings(raw: unknown): Standings | undefined {
  if (!isTextJSON(raw)) return undefined;
  return Object.fromEntries(
    Object.entries(raw).flatMap(([identity, entry]) => {
      const standing = isHexKey(identity) ? parseStanding(entry) : undefined;
      return standing === undefined ? [] : [[identity.toLowerCase(), standing]];
    }),
  );
}
