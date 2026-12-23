/** Who still tells a member who was off that the album was deleted, after the phones that know restarted. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, it } from "vite-plus/test";
import { ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, untilLists } from "./video-album.ts";

afterEach(closeAlbums);

function untilDeleted(peer: Peer) {
  return eventually(
    () => peer.store.folders(),
    ({ folders, deleted }) => folders.length === 0 && deleted?.length === 1,
    `${peer.name} hears that the album was deleted`,
    60_000,
  );
}

/** Until then `peer` may give `other` nothing, also not the news. */
function untilKnows(peer: Peer, other: Peer) {
  const { identityDrive } = other.store.debugState() as { identityDrive: string };
  return eventually(
    async () => readFileSync(join(peer.storageDir, "justus.json"), "utf8"),
    (saved) => {
      const { folders } = JSON.parse(saved) as { folders: { holders?: Record<string, string> }[] };
      return folders.some(({ holders }) => Object.values(holders ?? {}).includes(identityDrive));
    },
    `${peer.name} knows ${other.name}`,
    30_000,
  );
}

it.each([["Ada"], ["Ben"], ["Ada", "Ben"]])(
  "a member who was off hears of the delete from restarted %s %s",
  async (...names) => {
    const { net, admin, joiner: ben, third: cy, folderId } = await albumOfThree();
    for (const peer of [ben, cy]) await untilLists(peer, ["a.jpg"]);
    await untilKnows(ben, cy);
    await cy.stop();
    await ok(admin.store.deleteAlbum(folderId));
    await untilDeleted(ben);
    await Promise.all([admin.stop(), ben.stop()]);

    for (const { name, storageDir } of [admin, ben].filter((peer) => names.includes(peer.name))) {
      await net.peer(name, storageDir);
    }
    await untilDeleted(await net.peer("Cy", cy.storageDir));
  },
  240_000,
);
