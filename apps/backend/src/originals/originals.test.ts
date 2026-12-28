import { createHash } from "node:crypto";
import { expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world.ts";
import { type AlbumOriginal, createOriginals } from "./originals.ts";

const PICKED = "/staging/pick.png";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/** Ada adds a photo of which Mal's record gives the sha256, while all of Mal's file is on her phone. */
async function addBesideMals(bytes: Buffer) {
  const hub = createFakeHub();
  const store = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const drive = await store.openOwn("ada");
  const mal = await store.openOwn("mal");
  await mal.put("/photos/m1.png", bytes);
  const fs = createFakeFiles();
  fs.mkdirSync("/staging");
  fs.writeFileSync(PICKED, PNG);
  const theirs: AlbumOriginal = {
    folderId: "trip",
    id: "m1",
    drive: mal,
    path: "/photos/m1.png",
    facts: { v: 1, format: "png", bytes: bytes.length, hdr: "unknown" },
    sha256: createHash("sha256").update(PNG).digest("hex"),
    addedAt: 1,
    isMine: false,
  };
  const originals = createOriginals({
    fs,
    stagingFolder: "/staging",
    clearedFile: "/cleared.json",
    createHash: () => createHash("sha256"),
    freeBytes: () => 2 ** 40,
    newId: () => "p1",
    nextAddedAt: () => 2,
    listedIn: () => Promise.resolve([theirs]),
    connectedHolder: () => "yes",
    onHoldersChanged: () => () => {},
    noteHeld: () => Promise.resolve(),
    deleteOwn: () => Promise.resolve(),
    tell() {},
    log() {},
  });
  return originals.add({ path: PICKED, folderId: "trip" }, { drive });
}

it("stores a photo when somebody else's file only claims to be the same", async () => {
  expect(await addBesideMals(Buffer.from("another file"))).toMatchObject({ kind: "added" });
});

it("stores nothing when somebody else's file on this phone is the same", async () => {
  expect(await addBesideMals(PNG)).toMatchObject({ kind: "alreadyHere", ref: { id: "m1" } });
});
