/** When a phone that was off at the Remove stops giving photos to the removed person. */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { changedApp, closeChangedApps, coresIn } from "./changed-app.ts";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, keyOf, untilLists } from "./video-album.ts";

afterEach(async () => {
  await closeChangedApps();
  await closeAlbums();
});
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

it.each([{ isNew: true }, { isNew: false }])(
  "Ben has not heard, new identity $isNew",
  async ({ isNew }) => {
    const {
      net,
      admin,
      joiner,
      third: cy,
      folderId,
      joinerFolderId,
      thirdFolderId,
    } = await albumOfThree();
    let ben = joiner;
    await addPhoto(ben, joinerFolderId, "b1.jpg", 25);
    await addPhoto(cy, thirdFolderId, "c1.jpg", 35);
    for (const peer of [admin, ben, cy]) await untilLists(peer, ["a.jpg", "b1.jpg", "c1.jpg"]);
    await pause(3_000);
    const benKey = await keyOf(admin, "Ben");
    await ben.stop();
    await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
    await pause(2_000);
    await admin.stop();
    await cy.stop();
    const cores = await coresIn({ storageDir: cy.storageDir, driveKeys: [benKey] });
    ben = await net.peer("Ben", joiner.storageDir);
    const cache = join(ben.storageDir, "cache");
    mkdirSync(cache, { recursive: true });
    const big = join(cache, "big.jpg");
    const thumb = join(cache, "big-thumb.jpg");
    writeFileSync(big, randomBytes(20 * 1024 * 1024));
    writeFileSync(thumb, randomBytes(8));
    await ok(ben.store.add(big, "big.jpg", joinerFolderId, { thumb }));
    const app = await changedApp({
      net,
      cores,
      pauseMs: 50,
      ...(isNew ? {} : { identityDir: cy.storageDir }),
    });
    const files = `${benKey.slice(0, 8)} files`;
    const count = async () => (await app.blocks())[files] ?? 0;
    await eventually(
      async () => app.connections(),
      (n) => n > 0,
      "connected",
      60_000,
    );
    await pause(5_000);
    const early = await count();
    const adaAt = Date.now();
    await net.peer("Ada", admin.storageDir);
    let heardAt = 0;
    let last = early;
    let atHeard = 0;
    while (Date.now() - adaAt < 25_000) {
      const now = await count();
      last = now;
      if (
        !heardAt &&
        ben.events.some(({ event, fields }) => event === "note.kept" && fields.state === "out")
      ) {
        heardAt = Date.now();
        atHeard = now;
      }
      await pause(50);
    }
    expect(heardAt).toBeGreaterThan(0);
    expect(last).toBe(atHeard);
    if (isNew) expect(last).toBe(0);
    else expect(early).toBeGreaterThan(0);
  },
  240_000,
);
