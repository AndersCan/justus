import type { FolderSummary } from "@justus/core";

/** An album the person runs, with the keys one friend has in it. */
export type FriendAlbum = { id: string; name: string; keys: string[] };

interface AlbumsWithFriendOptions {
  albums: readonly FolderSummary[];
  identity: string;
}

interface IsInOptions {
  people: readonly { identity: string }[] | undefined;
  wanted: string;
}

function isIn(options: IsInOptions): boolean {
  return (options.people ?? []).some((person) => person.identity.toLowerCase() === options.wanted);
}

interface FriendAlbumsOptions {
  identity: string;
  folders: readonly FolderSummary[];
  archived: readonly FolderSummary[];
}

/**
 * The albums this friend is in, and the albums this phone runs that can add them. An album with
 * someone not read yet is never offered: the friend could be that person.
 */
export function friendAlbums(options: FriendAlbumsOptions) {
  const wanted = options.identity.toLowerCase();
  return {
    shared: [...options.folders, ...options.archived].filter(
      (album) => album.notice?.kind !== "removed" && isIn({ people: album.identities, wanted }),
    ),
    addable: options.folders.filter(
      (album) =>
        album.role === "creator" &&
        !isIn({ people: album.identities, wanted }) &&
        !isIn({ people: album.invitedFriends, wanted }) &&
        (album.identities ?? []).length >= album.members - 1,
    ),
  };
}

interface OutOfReachOptions extends FriendAlbumsOptions {
  /** The friends this phone finds without an album; undefined until read. */
  met: readonly string[] | undefined;
}

/**
 * Whether nothing brings the two phones together: no friend link and no album. An album with someone not read
 * yet could be shared with the friend, so then nobody is said to be out of reach.
 */
export function isOutOfReach(options: OutOfReachOptions): boolean {
  const { met, folders, archived } = options;
  const isMet = met === undefined || met.includes(options.identity.toLowerCase());
  const isAllRead = [...folders, ...archived].every((album) => {
    return (album.identities ?? []).length >= album.members - 1;
  });
  return !isMet && isAllRead && friendAlbums(options).shared.length === 0;
}

/** The albums this phone runs where the friend is a member, archived ones too. Identities compare in lower case, as the friends list does. */
export function albumsWithFriend(options: AlbumsWithFriendOptions): FriendAlbum[] {
  const wanted = options.identity.toLowerCase();
  const found: FriendAlbum[] = [];
  for (const album of options.albums) {
    if (album.role !== "creator") continue;
    const keys: string[] = [];
    for (const entry of album.identities ?? []) {
      if (entry.identity.toLowerCase() === wanted) keys.push(entry.key);
    }
    if (keys.length > 0) found.push({ id: album.id, name: album.name, keys });
  }
  return found;
}
