import type { FolderSummary } from "@justus/core";

/** An album the person runs, with the keys one friend has in it. */
export type FriendAlbum = { id: string; name: string; keys: string[] };

interface AlbumsWithFriendOptions {
  albums: readonly FolderSummary[];
  identity: string;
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
