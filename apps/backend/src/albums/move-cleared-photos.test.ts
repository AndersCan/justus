import { expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import { copyOwnEntries } from "./move.ts";

async function twoDrives() {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const from = await drives.openOwn("old");
  const to = await drives.openOwn("new");
  for (const id of ["p1", "p2", "p3"]) {
    await from.put(`/photos/${id}.jpg`, Buffer.from(`photo-${id}`));
    await from.put(`/thumbs/${id}.jpg`, Buffer.from(`thumb-${id}`));
  }
  return { from, to };
}

it("a photo that is not on this phone is skipped and reported, and every other one is copied", async () => {
  const { from, to } = await twoDrives();
  await from.clear("/photos/p1.jpg");
  const notHere: string[] = [];
  const options = { onNotHere: (path: string) => notHere.push(path) };
  expect(await copyOwnEntries(from, to, new Set(), options)).toBe(2);
  const paths: string[] = [];
  for await (const { path } of to.list("/")) paths.push(path);
  expect(paths.toSorted()).toEqual([
    "/photos/p2.jpg",
    "/photos/p3.jpg",
    "/thumbs/p2.jpg",
    "/thumbs/p3.jpg",
  ]);
  expect(notHere).toEqual(["/photos/p1.jpg"]);
});

it("a photo copied before its space was cleared is not reported", async () => {
  const { from, to } = await twoDrives();
  await copyOwnEntries(from, to, new Set());
  await from.clear("/photos/p1.jpg");
  const notHere: string[] = [];
  const options = { onNotHere: (path: string) => notHere.push(path) };
  expect(await copyOwnEntries(from, to, new Set(), options)).toBe(0);
  expect(notHere).toEqual([]);
});
