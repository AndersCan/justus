import { expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import { bringAlong, bringBack, type BringBackOptions, parseLeftOut } from "./bring-along.ts";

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
  const whole = { ...photo, sha256: "cd".repeat(32), isDismissed: true };
  expect(parseLeftOut([whole])).toEqual([whole]);
});

const SHA256 = "cd".repeat(32);

/** An old drive with one photo, and what bringing it back to the new drive did. */
async function oldPhoto() {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const from = await drives.openOwn("old");
  const to = await drives.openOwn("new");
  const metadata = { name: "Beach.jpg", sha256: SHA256 };
  await from.put("/photos/beach.jpg", Buffer.from("beach"), { metadata });
  const back: string[] = [];
  const pickedAgain: string[] = [];
  const options: BringBackOptions = {
    from,
    to,
    photos: [{ id: "beach", name: "Beach.jpg", driveKey: from.key, sha256: SHA256 }],
    isNoted: () => true,
    mayGoOn: () => true,
    inTurn: (step) => step(),
    async onBack(id) {
      back.push(id);
    },
    onPickedAgain(id) {
      pickedAgain.push(id);
    },
  };
  return { from, to, metadata, options, back, pickedAgain };
}

it("does not bring back a photo that was picked again, also while it was fetched", async () => {
  const { to, metadata, options, back, pickedAgain } = await oldPhoto();
  await bringBack({
    ...options,
    async inTurn(step) {
      await to.put("/photos/again.jpg", Buffer.from("beach"), { metadata });
      await step();
    },
  });
  expect(await pathsOn(to)).toEqual(["/photos/again.jpg"]);
  expect(pickedAgain).toEqual(["beach"]);
  expect(back).toEqual([]);
});

it("does not name a photo as left out that was picked again", async () => {
  const { from, to, metadata } = await oldPhoto();
  await from.clear("/photos/beach.jpg");
  const options = { from, to, deleted: new Set<string>() };
  expect(await bringAlong(options)).toMatchObject([{ id: "beach", sha256: SHA256 }]);
  await to.put("/photos/again.jpg", Buffer.from("beach"), { metadata });
  expect(await bringAlong(options)).toEqual([]);
});

it("stops when the phone is out of the album, before it fetches and before it copies", async () => {
  const { to, options, back } = await oldPhoto();
  const askedFor: string[] = [];
  function isNoted(id: string): boolean {
    askedFor.push(id);
    return true;
  }
  await bringBack({ ...options, isNoted, mayGoOn: () => false });
  expect(askedFor).toEqual([]);
  let isIn = true;
  await bringBack({
    ...options,
    mayGoOn: () => isIn,
    inTurn(step) {
      isIn = false;
      return step();
    },
  });
  expect(await pathsOn(to)).toEqual([]);
  expect(back).toEqual([]);
});

it("finishes a photo that a run cut short had copied already", async () => {
  const { to, metadata, options, back } = await oldPhoto();
  await to.put("/photos/beach.jpg", Buffer.from("beach"), { metadata });
  await bringBack({ ...options, isNoted: () => false });
  expect(back).toEqual(["beach"]);
});
