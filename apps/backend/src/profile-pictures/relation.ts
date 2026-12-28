import type { AlbumServing } from "../albums/serve-rule";
import { decideServing } from "../albums/serve-rule";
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
 * The picture relation of one person: whether they may see our picture and we may keep theirs.
 * Blocked is a stranger, a friend is close, and any album that gives them its drives makes them close. Otherwise an album whose lists are not read yet
 * may still say yes, so the answer is unknown; else a stranger.
 */
export function relationOf(options: RelationOptions): Relation {
  const { identity, isBlocked, isFriend, albums } = options;
  if (isBlocked) return "stranger";
  if (isFriend) return "close";
  if (albums.some(({ serving }) => decideServing(identity, serving).isServed)) return "close";
  if (albums.some(({ serving }) => !serving.areListsRead)) return "unknown";
  return "stranger";
}
