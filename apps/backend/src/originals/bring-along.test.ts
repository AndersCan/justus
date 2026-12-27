import { expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import { bringAlong, parseLeftOut } from "./bring-along.ts";

async function pathsOn(drive: Parameters<typeof bringAlong>[0]["to"]): Promise<string[]> {
  const paths: string[] = [];
  for await (const { path } of drive.list("/")) paths.push(path);
  return paths.toSorted();
}

it("copies what is here, names what is not, and says nothing of a deleted photo", async () => {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const from = await drives.openOwn("old");
  const to = await drives.openOwn("new");
  for (const id of ["here", "cleared", "deleted"]) {
    const metadata = { name: `${id} at the beach.jpg` };
    await from.put(`/photos/${id}.jpg`, Buffer.from(id), { metadata });
    await from.put(`/thumbs/${id}.jpg`, Buffer.from("small"));
  }
  for (const id of ["cleared", "deleted"]) await from.clear(`/photos/${id}.jpg`);
  const options = { from, to, deleted: new Set(["deleted"]) };
  const leftOut = [{ id: "cleared", name: "cleared at the beach.jpg", driveKey: from.key }];

  expect(await bringAlong(options)).toEqual(leftOut);
  expect(await bringAlong(options)).toEqual(leftOut);
  expect(await pathsOn(to)).toEqual(["/photos/here.jpg", "/thumbs/here.jpg"]);
});

it("reads back only whole entries of the saved list", () => {
  const photo = { id: "beach", name: "Beach.jpg", driveKey: "ab".repeat(32) };
  const saved: unknown = JSON.parse(JSON.stringify([photo, null, { ...photo, driveKey: "no" }, 3]));
  expect(parseLeftOut(saved)).toEqual([photo]);
  expect(parseLeftOut({ photo })).toEqual([]);
});
