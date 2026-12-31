import type {
  ComputerAlbumCount,
  ComputerProgress,
  ComputersSummary,
  OwnComputer,
  Photo,
} from "@justus/core";
import { copy } from "../../copy/copy";

/**
 * How one of the person's computers stands with an album.
 * "has": connected now, and it lacks nothing. "had": it lacked nothing when it was last connected.
 * "left": photos are left to save. "unread": it said nothing about the album yet, or is connected and its count is too new to trust.
 */
export type AlbumOnComputer = {
  computer: Pick<OwnComputer, "identity" | "name" | "isOnline">;
  kind: "has" | "had" | "left" | "unread";
  /** How many are left to save. 0 for "has" and "had". */
  photosLeft: number;
  /** Originals it does not keep. */
  notKept: number;
  /** Set when it lacked nothing at its last count: it has each photo this phone added until then. */
  hadAllUntil?: number;
  /** Set when it lacked nothing at its last count: that is without each photo added later. */
  lacksAfter?: number;
  /** It said so on the connection of now. */
  isNow?: boolean;
};

interface AlbumOptions {
  albumId: string;
  /** The photos of every album, as this phone lists them. */
  photos: readonly Pick<Photo, "folderId" | "mine" | "addedAt">[];
}

/** The computers that save this phone's albums. None on a computer: there `saves` is not set. */
export function savingComputers(summary: ComputersSummary | undefined): OwnComputer[] {
  return (summary?.computers ?? []).filter(({ saves }) => saves !== undefined);
}

interface AddedAfterOptions extends AlbumOptions {
  countedUntil: number;
}

/** What the count can be without. Others add by their own clocks: near enough, and one that is ahead only makes this wait longer. */
function addedAfter(options: AddedAfterOptions): number {
  const { albumId, photos, countedUntil } = options;
  const added = photos.filter(({ folderId, addedAt }) => {
    return folderId === albumId && addedAt > countedUntil;
  });
  return added.length;
}

/** Photos added later may not be in the count. After a start only what was added since is known to be later. */
export function countedUntilOf(album: ComputerAlbumCount): number {
  const { coversUntil, uncountedFrom = Infinity } = album;
  return coversUntil ?? uncountedFrom - 1;
}

/** How `computer` stands with the album; undefined for one that the phone does not give it. */
export function albumOnComputer(
  computer: OwnComputer,
  options: AlbumOptions,
): AlbumOnComputer | undefined {
  const album = computer.albums?.find(({ id }) => id === options.albumId);
  if (album === undefined) return undefined;
  const { photosLeft: leftThen, notKept = 0, coversUntil } = album;
  if (leftThen === undefined) return { computer, kind: "unread", photosLeft: 0, notKept };
  const countedUntil = countedUntilOf(album);
  const addedSince = addedAfter({ ...options, countedUntil });
  // A count over 0 has some of those in it already.
  const photosLeft = leftThen || addedSince;
  const isNow = computer.isOnline && album.isNow === true;
  const hadAllUntil = leftThen + notKept === 0 ? coversUntil : undefined;
  const lacksAfter = leftThen === 0 ? countedUntil : undefined;
  const state = { computer, photosLeft, notKept, hadAllUntil, lacksAfter, isNow };
  if (photosLeft > 0) return { ...state, kind: "left" };
  if (isNow) return { ...state, kind: "has" };
  // A count that is not trusted yet says nothing.
  return { ...state, kind: computer.isOnline ? "unread" : "had" };
}

const FURTHEST_FIRST: readonly AlbumOnComputer["kind"][] = ["has", "had", "left", "unread"];

/** How each of the person's computers stands with the album, the one that is furthest first. */
export function albumOnComputers(
  summary: ComputersSummary | undefined,
  options: AlbumOptions,
): AlbumOnComputer[] {
  const states = savingComputers(summary).flatMap((each) => albumOnComputer(each, options) ?? []);
  return states.toSorted((one, other) => {
    const byKind = FURTHEST_FIRST.indexOf(one.kind) - FURTHEST_FIRST.indexOf(other.kind);
    return byKind || one.photosLeft - other.photosLeft || one.notKept - other.notKept;
  });
}

/** Whether the computer has the whole album now. */
export function isAllThere(state: AlbumOnComputer): boolean {
  return state.kind === "has" && state.notKept === 0;
}

/** How a computer stands with one photo. "had": when it was last connected, and it is off now. */
export type PhotoOnComputer = "has" | "had" | "notYet" | "unsure";

/** What a computer's count of the album says of one of its photos. */
export function photoOnComputer(
  photo: Pick<Photo, "mine" | "addedAt">,
  state: AlbumOnComputer,
): PhotoOnComputer {
  const { computer, hadAllUntil, lacksAfter, isNow } = state;
  if (isAllThere(state)) return "has";
  if (lacksAfter !== undefined && photo.addedAt > lacksAfter) return "notYet";
  // A photo of somebody else can come here long after they added it.
  if (hadAllUntil === undefined || !photo.mine) return "unsure";
  if (isNow) return "has";
  return computer.isOnline ? "unsure" : "had";
}

/** What is left to save everywhere, with what this phone added since the computer counted. Undefined while nothing is known to be left, and a computer that just connected did not count every album again. */
export function savesNow(
  computer: OwnComputer,
  options: Pick<AlbumOptions, "photos">,
): ComputerProgress | undefined {
  const { saves, albums = [], isOnline } = computer;
  if (saves === undefined) return undefined;
  const added = albums.map((album) => {
    const state = albumOnComputer(computer, { ...options, albumId: album.id });
    return album.photosLeft === 0 && state?.kind === "left" ? state.photosLeft : 0;
  });
  const photosLeft = added.reduce((sum, count) => sum + count, saves.photosLeft);
  const isCounted = !isOnline || albums.every(({ isNow }) => isNow);
  return photosLeft + saves.albumsLeft > 0 || isCounted ? { ...saves, photosLeft } : undefined;
}

/** Whether photos wait for a computer that is not connected: nothing saves them now. */
export function isStuck(state: AlbumOnComputer): boolean {
  return state.kind === "left" && !state.computer.isOnline;
}

/** How that computer stands with the album in one line, without a full stop; undefined while it said nothing about it. */
export function albumLine(state: AlbumOnComputer): string | undefined {
  const { computer, kind, photosLeft, notKept: n } = state;
  const { name } = computer;
  switch (kind) {
    case "unread":
      return undefined;
    case "left":
      return copy("own_computers.photos_left", { n: photosLeft, name });
    case "has":
      return n === 0
        ? copy("own_computers.has_album", { name })
        : copy("own_computers.has_album_except", { name, n });
    case "had":
      return n === 0
        ? copy("own_computers.had_album", { name })
        : copy("own_computers.had_album_except", { name, n });
  }
}
