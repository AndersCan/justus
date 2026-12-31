/** When an album goes from a phone, the photos of the other people in it go from its disk, whichever way it goes. */
import { join } from "node:path";
import Corestore from "corestore";
import { afterEach, expect, it } from "vite-plus/test";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, keyOf, untilLists } from "./video-album.ts";

const WAIT_MS = 60_000;

afterEach(closeAlbums);

/** Ada is the Admin, Ben and Cy are in her album, and Ben's phone has a photo of each of them. */
async function albumWithPhotos() {
  const album = await albumOfThree();
  const { admin: ada, joiner: ben, third: cy, folderId, joinerFolderId, thirdFolderId } = album;
  await addPhoto(cy, thirdFolderId, "cy.jpg", 80);
  await Promise.all([ada, ben].map((peer) => untilLists(peer, ["a.jpg", "cy.jpg"])));
  const shareKey = (await ada.store.folders()).folders[0]?.shareKey ?? "";
  const albumKey = ben.albumKeyOf(shareKey);
  if (!albumKey) throw new Error("Ben's phone has no key of the album");
  const cyKey = await keyOf(ada, "Cy");
  return {
    ...album,
    ada,
    ben,
    cy,
    folderId,
    benFolderId: joinerFolderId,
    shareKey,
    albumKey,
    cyKey,
  };
}

interface OnDiskOptions {
  albumKey: Uint8Array;
}

/** The drives of other people in the album that the phone still has. */
async function othersOnDisk(phone: Peer, options: OnDiskOptions): Promise<string[]> {
  const drives = await phone.drives.drivesUnder(options.albumKey);
  return drives.flatMap(({ key, isOwn }) => (isOwn ? [] : key));
}

function untilGone(phone: Peer) {
  return eventually(
    () => phone.store.folders(),
    ({ folders }) => folders.length === 0,
    `the album is off ${phone.name}'s phone`,
    WAIT_MS,
  );
}

function untilRemoved(phone: Peer) {
  return eventually(
    async () => (await phone.store.folders()).folders[0]?.notice?.kind,
    (kind) => kind === "removed",
    `${phone.name} hears of the Remove`,
    WAIT_MS,
  );
}

type Lists = "whole" | "without the newest part" | "gone";

interface LoseOptions {
  shareKey: string;
  lists: Lists;
}

/** What a phone that is off has of the Admin's index after a link that went too soon. */
async function loseLists(phone: Peer, options: LoseOptions): Promise<void> {
  const { shareKey, lists } = options;
  if (lists === "whole") return;
  const store = new Corestore(join(phone.storageDir, "corestore"));
  const core = store.get({ key: Buffer.from(shareKey, "hex") });
  await core.ready();
  await core.clear(lists === "gone" ? 0 : core.length - 1, core.length);
  await core.close();
  await store.close();
}

it.each<{ lists: Lists }>([
  { lists: "whole" },
  { lists: "without the newest part" },
  { lists: "gone" },
])(
  "a delete heard after the start takes everybody's photos, with the lists $lists",
  async (row) => {
    const { net, ada, ben, cy, folderId, shareKey, albumKey } = await albumWithPhotos();
    await Promise.all([ben.stop(), cy.stop()]);
    await ok(ada.store.deleteAlbum(folderId));
    await loseLists(ben, { shareKey, lists: row.lists });
    const again = await net.peer("Ben", ben.storageDir);
    await untilGone(again);
    // The Admin's drive stays without photos: it has the delete note, which this phone passes on.
    expect(await othersOnDisk(again, { albumKey })).toEqual([shareKey]);
  },
  240_000,
);

it.each<{ lists: Lists }>([{ lists: "whole" }, { lists: "gone" }])(
  "somebody removed while they were off deletes everybody's photos with their copy, with the lists $lists",
  async ({ lists }) => {
    const { net, ada, ben, cy, folderId, benFolderId, shareKey, albumKey } =
      await albumWithPhotos();
    await Promise.all([ben.stop(), cy.stop()]);
    await ok(ada.store.removeMember(folderId, await keyOf(ada, "Ben")));
    await loseLists(ben, { shareKey, lists });
    const again = await net.peer("Ben", ben.storageDir);
    await untilRemoved(again);
    await ok(again.store.leaveAlbum(benFolderId, { isUnchecked: true, lastCopies: 9 }));
    await untilGone(again);
    expect(await othersOnDisk(again, { albumKey })).toEqual([]);
  },
  240_000,
);

it("Leave also takes the photos of somebody who was removed before", async () => {
  const { ada, ben, folderId, benFolderId, shareKey, albumKey, cyKey } = await albumWithPhotos();
  await ok(ada.store.removeMember(folderId, cyKey));
  await untilLists(ben, ["a.jpg"]);
  await ada.stop();
  await ok(ben.store.leaveAlbum(benFolderId, { isUnchecked: true, lastCopies: 9 }));
  await untilGone(ben);
  // The Admin's drive stays until she saw that Ben left.
  expect(await othersOnDisk(ben, { albumKey })).toEqual([shareKey]);
}, 240_000);

it("the Admin's delete also takes the photos of somebody who was removed before", async () => {
  const { ada, folderId, albumKey, cyKey } = await albumWithPhotos();
  await ok(ada.store.removeMember(folderId, cyKey));
  await untilLists(ada, ["a.jpg"]);
  await ok(ada.store.deleteAlbum(folderId));
  await untilGone(ada);
  expect(await othersOnDisk(ada, { albumKey })).toEqual([]);
}, 240_000);
