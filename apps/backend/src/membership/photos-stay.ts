/**
 * Who may take photos out of an album: screenshots, recordings, saving and sharing. Everybody may,
 * until the Admin says that the photos stay in Justus for one person. The Admin's phone tells only
 * that person's phone; nobody else in the album hears of it.
 */
import { isHexKey, isTextJSON } from "./records";

/** An album of this Admin, as far as it matters here. */
export interface AdminsAlbum {
  shareKey: string;
  /** The keys the album had before it moved: a phone that has not followed yet knows it by one of these. */
  pastKeys?: string[];
  /** The identities the photos stay in Justus for. */
  staysFor?: string[];
}

interface StayMessageOptions {
  /** The person the message is for. */
  identity: string;
  discoveryKeyOf(key: string): string;
}

/** The Admin to one person: the albums whose photos stay in Justus for them. The whole set: an album of this Admin not in it is free again. */
export interface PhotosStayMessage {
  kind: "photosStay";
  albums: string[];
}

export function photosStayFor(
  albums: readonly AdminsAlbum[],
  options: StayMessageOptions,
): PhotosStayMessage {
  const { identity, discoveryKeyOf } = options;
  const staying = albums.filter(({ staysFor }) => staysFor?.includes(identity));
  const keys = staying.flatMap(({ shareKey, pastKeys = [] }) => [shareKey, ...pastKeys]);
  const named = keys.slice(0, MAX_STAY_KEYS);
  return { kind: "photosStay", albums: named.map(discoveryKeyOf) };
}

/** 200 albums, each named by its key now and up to 10 it had before. */
const MAX_STAY_KEYS = 2_200;

/** The keys in a list off the wire or off disk, in lower case; anything else in it is left out. */
function readKeys(list: readonly unknown[]): string[] {
  return list.flatMap((one) =>
    typeof one === "string" && isHexKey(one) ? [one.toLowerCase()] : [],
  );
}

/** The message off the wire, or undefined when it is malformed: then what was heard before still holds. */
export function parsePhotosStay(value: unknown): PhotosStayMessage | undefined {
  if (!isTextJSON(value) || !Array.isArray(value.albums)) return undefined;
  const list: unknown[] = value.albums;
  const albums = readKeys(list);
  const isWhole = albums.length === list.length && list.length <= MAX_STAY_KEYS;
  return isWhole ? { kind: "photosStay", albums } : undefined;
}

interface ChangeOptions {
  identity: string;
  /** Whether this person may take photos out. */
  isAllowed: boolean;
}

/** The identities the photos stay for after the change, sorted; undefined when there are none. */
export function changeStaysFor(
  staysFor: readonly string[] | undefined,
  options: ChangeOptions,
): string[] | undefined {
  const { identity, isAllowed } = options;
  const others = (staysFor ?? []).filter((one) => one !== identity);
  const next = isAllowed ? others : [...others, identity].sort();
  return next.length === 0 ? undefined : next;
}

/** The saved list off disk; entries that are no identity are dropped. */
export function loadStaysFor(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const identities = new Set(readKeys(value));
  return identities.size === 0 ? undefined : [...identities].sort();
}
