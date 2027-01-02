import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { albumsWithFriend, type FriendAlbum } from "../../utils/friend-albums";
import { nameList } from "../../utils/people";
import { confirmAction, confirmWithCheckbox } from "../confirm";
import { lastKnownPhotos, lostOriginalsLines } from "../lost-originals";

export interface RemoveFriendOptions {
  identity: string;
  name: string;
  remove: (identity: string, albums?: FriendAlbum[]) => void;
  readAlbums: () => Promise<FriendAlbum[]>;
}

/** The albums this phone runs with the friend in them, read now; none when the read fails. */
export async function readFriendAlbums(identity: string): Promise<FriendAlbum[]> {
  const [, result] = await gateway.folders();
  return albumsWithFriend({
    albums: [...(result?.folders ?? []), ...(result?.archived ?? [])],
    identity,
  });
}

interface LostInOptions {
  name: string;
}

/** The originals an album loses with the friend, after the album's name. */
function lostIn(album: FriendAlbum, options: LostInOptions): string[] {
  const photos = lastKnownPhotos(album.id);
  const lines = album.keys.flatMap((key) =>
    lostOriginalsLines(photos, { key, name: options.name }),
  );
  if (lines.length === 0) return [];
  const text = lines.join(" ");
  return [`${album.name}: ${text}`];
}

let readingAlbums = false;

/** Asks first, and offers to take the friend out of the albums this phone runs too. */
export async function removeFriend(options: RemoveFriendOptions) {
  const { identity, name, remove } = options;
  // A second tap while the albums are read would open a second dialog.
  if (readingAlbums) return;
  readingAlbums = true;
  const albums = await options.readAlbums();
  readingAlbums = false;
  const about = [{ identity, name }];
  if (albums.length === 0) {
    const ok = await confirmAction({
      title: copy("settings_friends.confirm_title", { name }),
      detail: copy("settings_friends.confirm_detail", { name }),
      about,
      confirmLabel: copy("settings_friends.remove"),
      tone: "danger",
    });
    if (ok) remove(identity);
    return;
  }
  const albumNames = nameList(albums.map((album) => album.name));
  const answer = await confirmWithCheckbox({
    title: copy("settings_friends.confirm_title", { name }),
    detail: copy("settings_friends.confirm_detail_shared", { name }),
    about,
    confirmLabel: copy("settings_friends.remove"),
    tone: "danger",
    checkboxLabel: copy("settings_friends.also_remove", { name, albums: albumNames }),
    checkboxHint: [
      copy("settings_friends.also_remove_hint", { name, n: albums.length }),
      ...albums.flatMap((album) => lostIn(album, { name })),
    ].join(" "),
  });
  if (answer.ok) remove(identity, answer.checked ? albums : undefined);
}
