/** What a removed person with every old key gets, asked for by a changed app: Ada deletes the album. */
import { afterEach, expect, it } from "vite-plus/test";
import { changedApp, closeChangedApps } from "./changed-app.ts";
import { ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";
import { closeAlbums } from "./video-album.ts";
import { pause, removedCy } from "./p2p-remove-attacker.helpers.ts";

afterEach(async () => {
  await closeChangedApps();
  await closeAlbums();
});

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
