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
 * "left": photos are left to save. "needsUpdate": it lacks nothing it knows of, but its version of Justus can't say
 * which photos of this phone it counted. "unread": it said nothing about the album yet, or not enough. "off": somebody
 * chose not to save the album there; it may have some photos of it, and nothing says which.
 */
export type AlbumOnComputer = {
  computer: Pick<OwnComputer, "identity" | "name" | "isOnline">;
  kind: "has" | "had" | "left" | "needsUpdate" | "unread" | "off";
  /** How many are left to save. 0 for every kind but "left". */
  photosLeft: number;
  /** Originals it does not keep. */
  notKept: number;
  /** Its last count is with each photo of this phone whose `driveVersion` is not higher. Unset when it can't say. */
  readTo?: number;
  /** Set when it lacked nothing at its last count, and keeps every original. */
  hadAll?: boolean;
  /** It said so on the connection of now. */
  isNow?: boolean;
};

type CountedPhoto = Pick<Photo, "mine" | "driveVersion">;

interface AlbumOptions {
  albumId: string;
  /** The photos of every album, as this phone lists them. */
  photos: readonly (CountedPhoto & Pick<Photo, "folderId">)[];
}

/** The computers that save this phone's albums. None on a computer: there `saves` is not set. */
export function savingComputers(summary: ComputersSummary | undefined): OwnComputer[] {
  return (summary?.computers ?? []).filter(({ saves }) => saves !== undefined);
}

interface CountedOptions {
  readTo: number;
}

/** Whether a count that goes up to `readTo` is with the photo. Of a photo of somebody else nothing says so: it is taken as counted. */
function isCounted(photo: CountedPhoto, options: CountedOptions): boolean {
  if (!photo.mine) return true;
  return photo.driveVersion !== undefined && photo.driveVersion <= options.readTo;
}

/** How many of the album's photos the computer said nothing of when it counted. */
export function uncountedIn(
  album: ComputerAlbumCount,
  options: Pick<AlbumOptions, "photos">,
): number {
  const { id, readTo } = album;
  if (readTo === undefined) return 0;
  const inAlbum = options.photos.filter(({ folderId }) => folderId === id);
  return inAlbum.filter((photo) => !isCounted(photo, { readTo })).length;
}

interface KindOptions extends Pick<AlbumOnComputer, "photosLeft" | "isNow"> {
  computer: Pick<OwnComputer, "isOnline">;
}

function kindOf(album: ComputerAlbumCount, options: KindOptions): AlbumOnComputer["kind"] {
  const { photosLeft, isNow, computer } = options;
  if (photosLeft > 0) return "left";
  // Connected again, it did not list the album yet, and can be updated since.
  if (computer.isOnline && !isNow) return "unread";
  if (album.readTo === undefined) return album.isOld ? "needsUpdate" : "unread";
  return isNow ? "has" : "had";
}

/** How `computer` stands with the album; undefined for one that the phone does not give it. */
export function albumOnComputer(
  computer: OwnComputer,
  options: AlbumOptions,
): AlbumOnComputer | undefined {
  const album = computer.albums?.find(({ id }) => id === options.albumId);
  if (album === undefined) return undefined;
  if (album.isOff) return { computer, kind: "off", photosLeft: 0, notKept: 0 };
  const { photosLeft: leftThen, notKept = 0, readTo } = album;
  if (leftThen === undefined) return { computer, kind: "unread", photosLeft: 0, notKept };
  const photosLeft = leftThen + uncountedIn(album, options);
  const isNow = computer.isOnline && album.isNow === true;
  const hadAll = leftThen + notKept === 0;
  const kind = kindOf(album, { photosLeft, isNow, computer });
  return { computer, kind, photosLeft, notKept, readTo, hadAll, isNow };
}

const FURTHEST_FIRST: readonly AlbumOnComputer["kind"][] = [
  "has",
  "had",
  "left",
  "needsUpdate",
  "unread",
  "off",
];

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
export function photoOnComputer(photo: CountedPhoto, state: AlbumOnComputer): PhotoOnComputer {
  const { computer, readTo, hadAll, isNow } = state;
  if (isAllThere(state)) return "has";
  // A photo of somebody else can come here long after they added it.
  if (!photo.mine || readTo === undefined) return "unsure";
  if (!isCounted(photo, { readTo })) return "notYet";
  // It can be one of those that are left.
  if (!hadAll) return "unsure";
  if (isNow) return "has";
  return computer.isOnline ? "unsure" : "had";
}

/**
 * What is left to save everywhere, with what this phone added since the computer counted. Undefined while nothing is
 * known to be left and "everything" can't be said: it did not list every album again, or can't say what it counted.
 */
export function savesNow(
  computer: OwnComputer,
  options: Pick<AlbumOptions, "photos">,
): ComputerProgress | undefined {
  const { saves, albums: given = [], isOnline } = computer;
  if (saves === undefined) return undefined;
  const albums = given.filter(({ isOff }) => !isOff);
  // An album it said nothing of is in `albumsLeft`.
  const counted = albums.filter((album) => album.photosLeft !== undefined);
  const added = counted.reduce((sum, album) => sum + uncountedIn(album, options), 0);
  const photosLeft = saves.photosLeft + added;
  const isSure = albums.every(({ readTo, isNow }) => {
    return readTo !== undefined && (isNow || !isOnline);
  });
  return photosLeft + saves.albumsLeft > 0 || isSure ? { ...saves, photosLeft } : undefined;
}

/** Whether its version of Justus is too old to say which photos it has. */
export function needsUpdate(computer: OwnComputer): boolean {
  const { albums = [] } = computer;
  return albums.some(({ id }) => {
    return albumOnComputer(computer, { albumId: id, photos: [] })?.kind === "needsUpdate";
  });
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
    case "off":
      return copy("own_computers.not_saved_to", { name });
    case "needsUpdate":
      return copy("own_computers.update_to_see", { name });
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
