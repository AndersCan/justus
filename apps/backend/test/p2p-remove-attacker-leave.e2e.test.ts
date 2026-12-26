/** What a removed person with every old key gets, asked for by a changed app: Ben leaves. */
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
  { who: "no proof", isSilent: true, isRestarted: false },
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
