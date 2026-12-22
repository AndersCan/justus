import { describe, expect, it } from "vite-plus/test";
import { carryOverChanges } from "../../src/albums/move-changes.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import { copyAlbumEntries } from "../../src/rotate-album.ts";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../fakes/fake-world.ts";

const PAST = "a".repeat(64);
const MEMBER = "b".repeat(64);
const GONE = "c".repeat(64);

function phone() {
  const hub = createFakeHub();
  return createFakeDriveStore({ hub, node: addFakeNode(hub) });
}

async function paths(drive: Drive): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of drive.list("/photos")) found.push(entry.path);
  return found;
}

function removedFile(keys: string[]) {
  const entries = keys.map((key) => [key, { memberKey: key.split(":")[0], removedAt: 1 }]);
  return Buffer.from(JSON.stringify({ version: 1, removed: Object.fromEntries(entries) }));
}

describe("carrying over what changed during a move", () => {
  it("does not fail the copy of an album when a photo goes or comes meanwhile", async () => {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    for (const name of ["a", "b"]) await from.put(`/photos/${name}.jpg`, Buffer.from(name));
    const copyTo = from.copyTo.bind(from);
    from.copyTo = async (...args) => {
      if (args[0] === "/photos/a.jpg") {
        await from.del("/photos/b.jpg");
        await from.put("/photos/c.jpg", Buffer.from("c"));
      }
      // The bytes of a photo being deleted go before its entry does.
      return args[0] === "/photos/b.jpg" ? "timedOut" : copyTo(...args);
    };
    await copyAlbumEntries(from, to);
    const options = { from, to, earlier: [], copies: [] };
    expect(await carryOverChanges({ drives, log: () => {} }, options)).toEqual([null, 1]);
    expect(await paths(to)).toEqual(["/photos/a.jpg", "/photos/c.jpg"]);
    expect(await carryOverChanges({ drives, log: () => {} }, options)).toEqual([null, 0]);
  });

  it("carries over deletes on the drives the moved album reads", async () => {
    const drives = phone();
    const from = await drives.openOwn("old");
    const to = await drives.openOwn("new");
    const copy = await drives.openOwn("copy");
    await copy.put("/photos/p1.jpg", Buffer.from("1"));
    await copy.put("/photos/p2.jpg", Buffer.from("2"));
    await to.put("/removed.json", removedFile([`${MEMBER}:old`]));
    await from.put("/removed.json", removedFile([`${MEMBER}:new`, `${GONE}:x`, `${PAST}:p1`]));
    const earlier = [
      { key: MEMBER, name: "Ben" },
      { key: copy.key, name: "Eve" },
    ];
    const copies = [{ from: PAST, to: copy.key }];
    const [err] = await carryOverChanges({ drives, log: () => {} }, { from, to, earlier, copies });
    expect(err).toBeNull();
    expect(await paths(copy)).toEqual(["/photos/p2.jpg"]);
    const text = (await to.readSmall("/removed.json", 10_000)) ?? "";
    expect(Object.keys(JSON.parse(text).removed)).toEqual([`${MEMBER}:old`, `${MEMBER}:new`]);
  });
});
