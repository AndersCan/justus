/** What a phone that put an album away still passes on, after its own restart. */
import { afterEach, expect, it } from "vite-plus/test";
import { ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, untilLists } from "./video-album.ts";

afterEach(closeAlbums);

it("the Admin hears that somebody left while the Admin's phone was off, after both restart", async () => {
  const { net, admin, joiner: ben, joinerFolderId } = await albumOfThree();
  await untilLists(ben, ["a.jpg"]);
  await admin.stop();
  await ok(ben.store.leaveAlbum(joinerFolderId));
  await ben.stop();

  await net.peer("Ben", ben.storageDir);
  const ada = await net.peer("Ada", admin.storageDir);
  const { members } = await eventually(
    () => ada.store.status(),
    (status) => status.members.length === 2,
    "Ada lists Ben no more",
    60_000,
  );
  expect(members.map(({ name }: { name: string }) => name)).not.toContain("Ben");
}, 240_000);
