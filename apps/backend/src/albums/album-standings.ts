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

/** By identity, lower-case hex. Somebody missing is unknown. */
export type Standings = Readonly<Record<string, Standing>>;

export type PersonNews = Parameters<PersonActor["send"]>[0];

export interface TellOptions {
  identity: string;
  news: PersonNews;
}

/** `standings` after one person's machine took the news. The same object when that changed nothing. */
export function tellPerson(standings: Standings, options: TellOptions): Standings {
  const { identity, news } = options;
  const before = standings[identity] ?? NOBODY;
  const actor = personInAlbumMachine.create({ start: before });
  actor.send(news);
  const after = standingOf(actor);
  const isSame = JSON.stringify(after) === JSON.stringify(before);
  return isSame ? standings : { ...standings, [identity]: after };
}

export interface ListsNews {
  /** Who holds a drive on the lists now. */
  listed: ReadonlySet<string>;
  /** Who is on the removed list, with the counter of the "out" note behind the entry when it names one. */
  removed: ReadonlyMap<string, number | undefined>;
  /** The lists name a drive whose holder is not known: it can be anybody's, so nobody is missing for sure. */
  isSomebodyUnknown: boolean;
}

/** Tells everybody's machine what the lists say about them. */
export function tellLists(standings: Standings, news: ListsNews): Standings {
  const { listed, removed, isSomebodyUnknown } = news;
  const people = new Set([...Object.keys(standings), ...listed, ...removed.keys()]);
  let after = standings;
  for (const identity of people) {
    if (removed.has(identity)) {
      const counter = removed.get(identity);
      const payload = { says: "removed", ...(counter !== undefined && { counter }) } as const;
      after = tellPerson(after, { identity, news: { type: "listsRead", payload } });
    } else if (listed.has(identity)) {
      const payload = { says: "listed" } as const;
      after = tellPerson(after, { identity, news: { type: "listsRead", payload } });
    } else if (!isSomebodyUnknown) {
      const payload = { says: "absent" } as const;
      after = tellPerson(after, { identity, news: { type: "listsRead", payload } });
    }
  }
  return after;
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
