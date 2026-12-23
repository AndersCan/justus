/**
 * Old drives after a Remove, split by what the tests cover. Shared helpers live in
 * `p2p-old-drives.helpers.ts`. Real Corestore and Hyperswarm.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { albumKeyOn, eventually, realNet, type Net } from "./real-peers.ts";
import { albumIn, type Peer } from "./p2p-scenarios.ts";
import { ok, addPhoto, letIn, open, pathsOn, ask } from "./p2p-old-drives.helpers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

describe("old drives after a Remove", () => {
  it("a phone that follows a Remove no longer says it holds photos it has not fetched again", async () => {
    const net = await realNet();
    nets.push(net);
    const ada = await net.peer("Ada");
    const ben = await net.peer("Ben");
    const cy = await net.peer("Cy");
    const created = await ok(ada.store.createFolder("Trip"));
    const { id: folderId, shareKey, invite } = created.folder;
    await ok(ada.store.setActive(folderId));
    const benKey = await letIn(ada, ben, folderId, invite!.code);
    const cyOld = await letIn(ada, cy, folderId, invite!.code);
    await addPhoto(ada, folderId, "one.jpg", 10);
    await eventually(
      () => albumIn(cy.store, shareKey),
      (a) => a?.role === "member",
      "Cy a member of the album",
      30_000,
    );
    const onCy = await open(cy, { key: shareKey, albumKey: albumKeyOn(cy, shareKey) });
    const [one] = await pathsOn(onCy, 1);
    expect(await ask(onCy, one!.photo)).toBe("here");
    const heldPath = `/held/${one!.photo.slice("/photos/".length).split(".")[0]}`;
    const cyDrive = await open(cy, { key: cyOld, albumKey: albumKeyOn(cy, shareKey) });
    await cyDrive.put("/holding.json", Buffer.from(JSON.stringify({ version: 1 })));
    await cyDrive.put(heldPath, Buffer.from("1"));

    await ok(ada.store.removeMember(folderId, benKey));
    const moved = await eventually(
      async () => (await cy.store.folders()).folders[0],
      (a) => a !== undefined && a.shareKey !== shareKey && a.role === "member",
      "Cy following the album",
      30_000,
    );
    const albumKey = albumKeyOn(cy, moved!.shareKey);
    const newAlbum = await open(cy, { key: moved!.shareKey, albumKey });
    const members = await eventually(
      async () =>
        Object.values(
          JSON.parse((await newAlbum.readSmall("/members.json", 65_536)) ?? "{}").members ?? {},
        ) as { key: string }[],
      (list) => list.length === 1,
      "Cy on the new album's list",
      30_000,
    );
    const cyNew = await open(cy, { key: members[0]!.key, albumKey });
    expect(cyNew.key).not.toBe(cyOld);
    await cy.store.list({ all: true });
    const marks: string[] = [];
    for await (const entry of cyNew.list("/held")) marks.push(entry.path);
    expect(await newAlbum.has(one!.photo)).toBe(false);
    expect(marks).toEqual([]);
  }, 90_000);
});
