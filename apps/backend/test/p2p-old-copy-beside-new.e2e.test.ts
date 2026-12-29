/** Somebody who came into the album again by a new link has their old copy beside it. The two share drives, and each keeps its photos when something ends in the other. */
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { startOld } from "./old-data.helpers.ts";
import { letIn, ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";

const MOVED = { version: "v1.4.0", state: "moved" } as const;
const ALL = ["ada.jpg", "ben.jpg", "cy.jpg"];
/** What Cy's old copy has. */
const OLD = ["ada.jpg", "cy.jpg"];
/** Longer than a phone takes to clear what it lets go of. */
const SETTLE_MS = 5_000;

let net: Net;
beforeEach(async () => {
  net = await realNet();
});
afterEach(() => net.destroy());

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
}

async function namesIn(peer: Peer, albumId: string): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  const names = photos.flatMap(({ folderId, name }) => (folderId === albumId ? [name] : []));
  return names.toSorted();
}

async function albumOf(peer: Peer, options: { isOld: boolean }) {
  const { folders } = await peer.store.folders();
  return folders.find(({ notice }) => (notice?.kind === "oldVersion") === options.isOld);
}

async function bothAlbums() {
  const [ada, ben, cy] = [
    await startOld(net, { ...MOVED, name: "Ada" }),
    await startOld(net, { ...MOVED, name: "Ben" }),
    await startOld(net, { ...MOVED, name: "Cy" }),
  ];
  const { id = "", invite } = (await albumOf(ada, { isOld: false })) ?? {};
  await letIn(ada, cy, id, invite?.code ?? "");
  const now = await eventually(
    () => albumOf(cy, { isOld: false }),
    (album) => album?.role === "member",
    "Cy is in the album",
    30_000,
  );
  const old = await albumOf(cy, { isOld: true });
  if (!now || !old) throw new Error("Cy does not have both albums");
  await eventually(
    () => namesIn(cy, now.id),
    (names) => names.join() === ALL.join(),
    "Cy has each photo",
    30_000,
  );
  expect(await namesIn(cy, old.id)).toEqual(OLD);
  return { ada, ben, cy, id, now, old };
}

/** Also once Cy's phone started again with nobody to get a photo from. */
async function expectOldCopyWhole(world: Awaited<ReturnType<typeof bothAlbums>>): Promise<void> {
  const { ada, ben, cy, old } = world;
  await settle();
  expect(await namesIn(cy, old.id)).toEqual(OLD);
  for (const peer of [cy, ada, ben]) await peer.stop();
  const again = await net.peer("Cy", cy.storageDir);
  await settle();
  expect(await namesIn(again, old.id)).toEqual(OLD);
}

const ENDS = ["Cy leaves", "Cy is removed", "Ada deletes it", "Ada deletes Cy's photo"] as const;

it.each(ENDS)(
  "the old copy keeps its photos after this in the new album: %s",
  async (how) => {
    const world = await bothAlbums();
    const { ada, cy, id, now } = world;
    if (how === "Cy leaves") await ok(cy.store.leaveAlbum(now.id));
    else if (how === "Ada deletes it") await ok(ada.store.deleteAlbum(id));
    else if (how === "Cy is removed") {
      const { members }: { members: { key: string; name: string }[] } = await ada.store.status();
      await ok(ada.store.removeMember(id, members.find(({ name }) => name === "Cy")?.key ?? ""));
    } else {
      const photos = await ada.store.list({ all: true });
      const photo = photos.find(({ name }) => name === "cy.jpg");
      await ok(ada.store.remove(photo?.id ?? "", photo?.folderId));
    }
    await expectOldCopyWhole(world);
  },
  120_000,
);

it("deleting the old copy leaves the new album whole, also after a restart", async () => {
  const { ada, ben, cy, now, old } = await bothAlbums();
  await ok(cy.store.leaveAlbum(old.id));
  await settle();
  expect(await namesIn(cy, now.id)).toEqual(ALL);
  await cy.stop();
  const again = await net.peer("Cy", cy.storageDir);
  await eventually(
    () => namesIn(again, now.id),
    (names) => names.join() === ALL.join(),
    "Cy has each photo again",
    30_000,
  );
  for (const peer of [ada, ben]) {
    const { id = "" } = (await albumOf(peer, { isOld: false })) ?? {};
    expect(await namesIn(peer, id)).toEqual(ALL);
  }
}, 120_000);
