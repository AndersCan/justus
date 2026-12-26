/** What a removed person with every old key gets, asked for by a changed app: restarts. */
import { afterEach, expect, it } from "vite-plus/test";
import { changedApp, closeChangedApps } from "../changed-app.ts";
import { eventually } from "../real-peers.ts";
import { closeAlbums } from "../video-album.ts";
import { pause, removedCy } from "./removed-cy.ts";

afterEach(async () => {
  await closeChangedApps();
  await closeAlbums();
});

it.each(["Ada", "Ben"])(
  "restart of %s",
  async (who) => {
    const { net, admin, ben, dee, cores, received } = await removedCy();
    const phone = who === "Ada" ? admin : ben;
    await Promise.all([admin.stop(), ben.stop(), dee.stop()]);
    const app = await changedApp({ net, cores });
    await net.peer(who, phone.storageDir);
    await eventually(
      () => Promise.resolve(app.connections()),
      (n) => n > 0,
      "connected",
      60_000,
    );
    await pause(12_000);
    expect(await received(app)).toEqual([]);
  },
  240_000,
);
