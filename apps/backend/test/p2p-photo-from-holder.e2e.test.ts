/** Real phones: a photo's adder goes away, and a phone that has no copy opens it from one that has. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { albumIn, sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { eventually, realNet, type Net } from "./real-peers.ts";
import { smallPhoto } from "./small-photo.ts";

/** Longer than one storage block, like a real display copy. */
const DISPLAY = Buffer.concat([smallPhoto(), Buffer.alloc(200_000, "display")]);
const THUMB = Buffer.concat([smallPhoto(), Buffer.alloc(9_000, "thumb")]);
const NAME = "pic.jpg";

const nets: Net[] = [];
const servers = new Map<string, FakeLoopbackServer>();

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
  servers.clear();
});

/** An album of Ada's with Ben and Cy in it, each phone with its own photo routes. */
async function albumOfThree() {
  const real = await realNet();
  nets.push(real);
  const net: Net = {
    ...real,
    peer(name, storageDir) {
      const server = new FakeLoopbackServer();
      servers.set(name, server);
      const options = { server: server as unknown as PhotoStoreDeps["server"] };
      return real.peer(name, storageDir, options as Parameters<Net["peer"]>[2]);
    },
  };
  const { admin, joiner, folderId, shareKey, joinerFolderId } = await sharedAlbum(
    net,
    "Ada",
    "Ben",
  );
  const third = await net.peer("Cy");
  const { folders } = await admin.store.folders();
  const { identityDrive } = admin.store.debugState() as { identityDrive: string };
  await third.store.ask({ code: folders[0]?.invite?.code ?? "", owner: identityDrive });
  const { requests } = await eventually(
    () => admin.store.requests(),
    (waiting) => waiting.requests.length === 1,
    "Cy's request on the Admin's phone",
  );
  await admin.store.respond(folderId, requests[0]?.requesterKey ?? "", true, "member");
  await eventually(
    () => albumIn(third.store, shareKey),
    (found) => found?.role === "member" && !found.pending,
    "Cy in the album",
  );
  return { admin, joiner, third, joinerFolderId };
}

async function photoOn(peer: Peer) {
  const photos = await peer.store.list({ all: true });
  return photos.find((photo) => photo.name === NAME);
}

/** Opens the photo the way the Web layer does: it loads the photo's route. */
async function openedOn(peer: Peer) {
  const { pathname } = new URL((await photoOn(peer))?.url ?? "");
  const answer = await servers.get(peer.name)?.getForTest(pathname);
  return { status: answer?.status, isWhole: answer?.body.equals(DISPLAY) };
}

it("a Collaborator's photo opens for the third phone, and from there for the Admin once its adder is away", async () => {
  const { admin, joiner: adder, third, joinerFolderId } = await albumOfThree();
  const display = join(adder.storageDir, "cache", NAME);
  const thumb = join(adder.storageDir, "cache", "pic-thumb.jpg");
  writeFileSync(display, DISPLAY);
  writeFileSync(thumb, THUMB);
  const [failure] = await adder.store.add(display, NAME, joinerFolderId, { thumb });
  expect(failure).toBeNull();
  const isListed = (peer: Peer) =>
    eventually(() => photoOn(peer), Boolean, `the photo on ${peer.name}'s phone`);
  await Promise.all([isListed(third), isListed(admin)]);

  expect(await openedOn(third)).toEqual({ status: 200, isWhole: true });
  await eventually(
    async () => (await photoOn(third))?.holders,
    (holders) => holders?.kind === "inAlbum" && holders.here,
    "the third phone holds the photo",
  );
  expect((await photoOn(admin))?.holders).toMatchObject({ here: false });
  await adder.stop();

  expect(await openedOn(admin)).toEqual({ status: 200, isWhole: true });
}, 60_000);
