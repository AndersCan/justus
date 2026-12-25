import type { AlbumServing } from "../albums/serve-rule";
import { isOut } from "../albums/serve-rule";
import { isGivenAlbum } from "../albums/person-in-album-machine";
import type { Relation } from "./sharing";

export interface RelationOptions {
  identity: string;
  /** This phone blocked them: nothing of theirs is kept or shown, whatever else is true. */
  isBlocked: boolean;
  /** A friend added on this phone. */
  isFriend: boolean;
  /** Every album this phone holds, as the serving rule sees it. */
  albums: readonly { serving: AlbumServing }[];
}

/**
 * Whether `identity` may see our picture and we may keep theirs, by the same standings the
 * serving rule uses. A standing that is out (asked, removing, removed, left) gives nothing.
 */
function isCloseIn(identity: string, album: AlbumServing): boolean {
  const name = album.standings[identity]?.name ?? "unknown";
  if (isOut(name)) return false;
  // Old lists may not know yet that somebody was removed, so only the Admin counts before they are read.
  return identity === album.admin || (album.areListsRead && isGivenAlbum(name));
}

/**
 * The picture relation of one person. Blocked is a stranger, a friend is close, and any album
 * that gives them its drives makes them close. Otherwise an album whose lists are not read yet
 * may still say yes, so the answer is unknown; else a stranger.
 */
export function relationOf(options: RelationOptions): Relation {
  const { identity, isBlocked, isFriend, albums } = options;
  if (isBlocked) return "stranger";
  if (isFriend) return "close";
  if (albums.some(({ serving }) => isCloseIn(identity, serving))) return "close";
  if (albums.some(({ serving }) => !serving.areListsRead)) return "unknown";
  return "stranger";
}
