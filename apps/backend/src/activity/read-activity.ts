/** What this computer did, with the names of the people and albums, for its own window and for `justus status`. */
import type { ActivityItem, ComputerActivity } from "@justus/core";
import type { SavedAlbum } from "../command-line/saved-albums";
import type { Contact } from "../peers/contacts";
import type { PhotoStore } from "../photo-store";
import { isWholeSpan, type LatestEntry, totalsOfLog } from "./activity-log";

/** Less than this is mostly the lists of an album, and says nothing to a person. */
export const LEAST_SENT = 100_000;
export const LATEST_SHOWN = 5;

interface NamedPerson {
  identity: string;
  name: string;
}

export interface ReadActivityPorts {
  store: Pick<PhotoStore, "activityLog" | "computers" | "contacts" | "savedAlbums">;
  /** The people saved as friends here. */
  friends(): readonly NamedPerson[];
  freeBytes(): number | undefined;
  now(): number;
}

/** Bound to the ports of {@link readActivity}. */
export type ReadActivity = () => Promise<ComputerActivity | undefined>;

interface NamesOptions {
  owner: NamedPerson;
  friends: readonly NamedPerson[];
}

/** What to call each person, by identity: as they are saved here, else as an album names them. "" names nobody. */
export function namesOf(
  contacts: readonly Contact[],
  options: NamesOptions,
): ReadonlyMap<string, string> {
  const { owner, friends } = options;
  const names = new Map<string, string>();
  const byId = [...contacts].sort((a, b) => a.id.localeCompare(b.id));
  for (const contact of byId) {
    if (contact.identity === undefined) continue;
    if (!names.get(contact.identity)) names.set(contact.identity, contact.name);
  }
  for (const friend of friends) {
    if (friend.name !== "" || !names.has(friend.identity)) names.set(friend.identity, friend.name);
  }
  names.set(owner.identity, owner.name);
  return names;
}

/** How many photos and videos are on this computer; undefined while an album is not read that far. */
export function photosHere(albums: readonly SavedAlbum[]): number | undefined {
  let total = 0;
  for (const { here } of albums) {
    if (here === undefined) return undefined;
    total += here;
  }
  return total;
}

interface ItemOptions {
  names: ReadonlyMap<string, string>;
  /** By id. */
  albums: ReadonlyMap<string, string>;
}

/** One of the latest things with names in place of ids; a field without a name is left out. Who only asked to join can be on no list yet: their request names them. */
export function itemOf(entry: LatestEntry, options: ItemOptions): ActivityItem {
  const { names, albums } = options;
  const albumName = albums.get(entry.album);
  const album = albumName === undefined || albumName === "" ? {} : { album: albumName };
  if (entry.kind === "saved") {
    return { kind: "saved", at: entry.at, count: entry.count, ...album };
  }
  if (entry.kind === "sent") {
    const name = names.get(entry.person);
    const person = name === undefined || name === "" ? {} : { person: name };
    return { kind: "sent", at: entry.at, bytes: entry.bytes, ...album, ...person };
  }
  const listed = names.get(entry.person);
  const name = listed === undefined || listed === "" ? entry.name : listed;
  const person = name === "" ? {} : { person: name };
  return { kind: "asked", at: entry.at, ...album, ...person };
}

/** Most bytes first. Two people of one name read as one. */
export function sentTotals(
  sent: ReadonlyMap<string, number>,
  names: ReadonlyMap<string, string>,
): ComputerActivity["sent"] {
  const byName = new Map<string, number>();
  let others = 0;
  let bytes = 0;
  for (const [person, count] of sent) {
    bytes += count;
    const name = names.get(person);
    if (name === undefined || name === "") {
      others += 1;
    } else {
      byName.set(name, (byName.get(name) ?? 0) + count);
    }
  }
  const mostFirst = [...byName].sort(([, one], [, other]) => other - one);
  const people = mostFirst.map(([name]) => name);
  return { bytes, people, others };
}

/** Everything the window shows; undefined when this is nobody's computer, or its person removed it. */
export async function readActivity(
  ports: ReadActivityPorts,
): Promise<ComputerActivity | undefined> {
  const { store } = ports;
  const log = await store.activityLog();
  if (log === undefined) return undefined;
  const { owner } = (await store.computers()).read();
  if (owner === undefined) return undefined;
  const [contacts, saved] = await Promise.all([store.contacts(), store.savedAlbums()]);
  const current = ports.now();
  const names = namesOf(contacts, { owner, friends: ports.friends() });
  const albums = new Map<string, string>();
  for (const album of saved.albums) albums.set(album.id, album.name);
  const totals = totalsOfLog(log, { now: current });
  const sent = new Map<string, number>();
  for (const [person, bytes] of totals.sent) {
    if (bytes >= LEAST_SENT) sent.set(person, bytes);
  }
  const worthALine = log.latest.filter((entry) => {
    return entry.kind !== "sent" || entry.bytes >= LEAST_SENT;
  });
  const shown = worthALine.slice(0, LATEST_SHOWN);
  const latest = shown.map((entry) => itemOf(entry, { names, albums }));
  const photos = photosHere(saved.albums);
  const free = ports.freeBytes();
  return {
    isPhoneConnected: saved.isPersonConnected,
    ...(photos === undefined ? {} : { photos }),
    ...(free === undefined ? {} : { freeBytes: free }),
    ...(isWholeSpan(log, { now: current }) ? {} : { since: log.since }),
    saved: totals.saved,
    sent: sentTotals(sent, names),
    asked: totals.asked,
    latest,
  };
}
