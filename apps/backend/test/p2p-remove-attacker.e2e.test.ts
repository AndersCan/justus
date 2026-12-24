/** What a removed person with every old key gets, asked for by a changed app. */
import { afterEach, expect, it } from "vite-plus/test";
import { changedApp, closeChangedApps, coresIn } from "./changed-app.ts";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, joinAlbum, keyOf, untilLists } from "./video-album.ts";

afterEach(async () => {
  await closeChangedApps();
  await closeAlbums();
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Ada, Ben, Dee and Cy; Cy removed, Ben and Dee heard it, and a photo of Dee's came after. */
async function removedCy() {
  const { net, admin, joiner: ben, third: cy, folderId, joinerFolderId } = await albumOfThree();
  const { peer: dee, folderId: deeFolder } = await joinAlbum({ net, admin, name: "Dee" });
  await addPhoto(dee, deeFolder, "d1.jpg", 20);
  await addPhoto(ben, joinerFolderId, "b1.jpg", 25);
  const before = ["a.jpg", "b1.jpg", "d1.jpg"];
  for (const peer of [admin, ben, cy, dee]) await untilLists(peer, before);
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
  await cy.stop();
  const cores = await coresIn({ storageDir: cy.storageDir, driveKeys: drives });
  await addPhoto(dee, deeFolder, "d2.jpg", 40);
  for (const peer of [admin, ben]) await untilLists(peer, [...before, "d2.jpg"]);
  await pause(4_000);
  const names = Object.fromEntries(drives.map((d, i) => [d.slice(0, 8), ["Ada", "Ben", "Dee"][i]]));
  const received = async (app: Awaited<ReturnType<typeof changedApp>>) => {
    return Object.entries(await app.blocks()).map(
      ([core, count]) => `${names[core.slice(0, 8)]}${core.slice(8)}=${count}`,
    );
  };
  return { net, admin, ben, dee, cy, cores, folderId, joinerFolderId, received };
}

it.each(["Ada", "Ben"])(
  "restart of %s",
  async (who) => {
    const { net, admin, ben, dee, cores, received } = await removedCy();
    const phone = who === "Ada" ? admin : ben;
    await Promise.all([admin.stop(), ben.stop(), dee.stop()]);
    const app = await changedApp({ net, cores });
    await net.peer(who, phone.storageDir);
    await eventually(
      async () => app.connections(),
      (n) => n > 0,
      "connected",
      60_000,
    );
    await pause(12_000);
    expect(await received(app)).toEqual([]);
  },
  240_000,
);

it.each([
  { who: "new identity", isSilent: false, isRestarted: false },
  { who: "no proof", isSilent: true, isRestarted: false },
  { who: "new identity", isSilent: false, isRestarted: true },
  { who: "no proof", isSilent: true, isRestarted: true },
])(
  "Ben leaves, $who, restarted $isRestarted",
  async ({ isSilent, isRestarted }) => {
    const { net, admin, ben, dee, cores, joinerFolderId, received } = await removedCy();
    await Promise.all([admin.stop(), dee.stop()]);
    const app = await changedApp({ net, cores, isSilent });
    await eventually(
      async () => app.connections(),
      (n) => n > 0,
      "connected",
      60_000,
    );
    await pause(4_000);
    expect(await received(app)).toEqual([]);
    await ok(ben.store.leaveAlbum(joinerFolderId));
    if (isRestarted) {
      await pause(1_000);
      await ben.stop();
      await net.peer("Ben", ben.storageDir);
      await pause(8_000);
    }
    await pause(12_000);
    expect(await received(app)).toEqual([]);
  },
  240_000,
);

it.each([
  { who: "new identity", isSilent: false },
  { who: "no proof", isSilent: true },
])(
  "Ben's leave completes, $who",
  async ({ isSilent }) => {
    const { net, ben, dee, cores, joinerFolderId, received } = await removedCy();
    await dee.stop();
    const app = await changedApp({ net, cores, isSilent });
    await eventually(
      async () => app.connections(),
      (n) => n > 0,
      "connected",
      60_000,
    );
    await pause(4_000);
    await ok(ben.store.leaveAlbum(joinerFolderId));
    await pause(15_000);
    const got = await received(app);
    expect(got).toEqual([]);
  },
  240_000,
);

it.each([
  { who: "new identity", isSilent: false, isRestarted: false },
  { who: "new identity", isSilent: false, isRestarted: true },
  { who: "no proof", isSilent: true, isRestarted: true },
])(
  "Ada deletes the album, $who, restarted $isRestarted",
  async ({ isSilent, isRestarted }) => {
    const { net, admin, ben, dee, cores, folderId, received } = await removedCy();
    await Promise.all([ben.stop(), dee.stop()]);
    const app = await changedApp({ net, cores, isSilent });
    await eventually(
      async () => app.connections(),
      (n) => n > 0,
      "connected",
      60_000,
    );
    await pause(4_000);
    await ok(admin.store.deleteAlbum(folderId));
    if (isRestarted) {
      await pause(1_000);
      await admin.stop();
      await net.peer("Ada", admin.storageDir);
    }
    await pause(15_000);
    expect(await received(app)).toEqual([]);
  },
  240_000,
);
