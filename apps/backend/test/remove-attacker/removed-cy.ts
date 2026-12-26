import { type changedApp, coresIn } from "../changed-app.ts";
import { addPhoto, ok } from "../p2p-old-drives.helpers.ts";
import { eventually } from "../real-peers.ts";
import { albumOfThree, joinAlbum, keyOf, untilLists } from "../video-album.ts";

export function pause(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Ada, Ben, Dee and Cy; Cy removed, Ben and Dee heard it, and a photo of Dee's came after. */
export async function removedCy() {
  const {
    net,
    admin,
    joiner: ben,
    third: removed,
    folderId,
    joinerFolderId,
  } = await albumOfThree();
  const { peer: dee, folderId: deeFolder } = await joinAlbum({ net, admin, name: "Dee" });
  await addPhoto(dee, deeFolder, "d1.jpg", 20);
  await addPhoto(ben, joinerFolderId, "b1.jpg", 25);
  const before = ["a.jpg", "b1.jpg", "d1.jpg"];
  for (const peer of [admin, ben, removed, dee]) await untilLists(peer, before);
  const { folders } = await admin.store.folders();
  const drives = [folders[0]?.shareKey ?? "", await keyOf(admin, "Ben"), await keyOf(admin, "Dee")];
  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
  for (const peer of [ben, dee]) {
    await eventually(
      () => peer.store.status(),
      ({ members }) => members.length === 3,
      "Cy gone",
    );
  }
  await removed.stop();
  const cores = await coresIn({ storageDir: removed.storageDir, driveKeys: drives });
  await addPhoto(dee, deeFolder, "d2.jpg", 40);
  for (const peer of [admin, ben]) await untilLists(peer, [...before, "d2.jpg"]);
  await pause(4_000);
  const names = Object.fromEntries(drives.map((d, i) => [d.slice(0, 8), ["Ada", "Ben", "Dee"][i]]));
  async function received(app: Awaited<ReturnType<typeof changedApp>>) {
    return Object.entries(await app.blocks()).map(([core, count]) => {
      const name = names[core.slice(0, 8)];
      const rest = core.slice(8);
      return `${name}${rest}=${count}`;
    });
  }
  return { net, admin, ben, dee, cores, folderId, joinerFolderId, received };
}
