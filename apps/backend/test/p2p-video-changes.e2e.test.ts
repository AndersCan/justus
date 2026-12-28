/** An album with videos changes its people, or goes, on real phones. */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../src/photo-error.ts";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import type { VideoRequest } from "../src/video/add-video-files.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { albumIn, sharedAlbum, type Peer, type SyncStatus } from "./p2p-scenarios.ts";
import { eventually, realNet, type Net } from "./real-peers.ts";
import { smallPhoto } from "./small-photo.ts";

/** Longer than one storage block, so the drive is taken from its first piece on. */
const MP4 = readFileSync(
  fileURLToPath(new URL("../../../packages/core/fixtures/video/chrome.mp4", import.meta.url)),
);
const nets: Net[] = [];
const servers = new Map<string, NodeRouteServer>();

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
  await Promise.all([...servers.values()].map((server) => server.close()));
  servers.clear();
});

type PeerOptions = Parameters<Net["peer"]>[2];

interface WantedVideo {
  name: string;
  folderId: string;
  /** Two hex digits: videos with the same ones come from the same picked file. */
  source?: string;
}

/** Puts a video and its poster in the phone's cache folder and describes them. */
function videoOn(peer: Peer, wanted: WantedVideo): VideoRequest {
  const { name, folderId, source = "ab" } = wanted;
  const folder = join(peer.storageDir, "cache", name);
  mkdirSync(folder, { recursive: true });
  const path = join(folder, "video.mp4");
  const poster = join(folder, "poster.jpg");
  writeFileSync(path, MP4);
  writeFileSync(poster, smallPhoto());
  const picked = { name, sha256: source.repeat(32), size: 9_000_000 };
  return { path, poster, folderId, quality: "default", source: picked };
}

/** Holds a video open after its first piece, in each drive the phone makes from now on. */
function holdVideoWrites(peer: Peer) {
  const begun = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const openOwn = peer.drives.openOwn.bind(peer.drives);
  peer.drives.openOwn = async (...args) => {
    const drive = await openOwn(...args);
    const writeStream = drive.writeStream.bind(drive);
    drive.writeStream = (path, options) => {
      const writer = writeStream(path, options);
      const write = async (piece: Uint8Array) => {
        await writer.write(piece);
        begun.resolve();
        await held.promise;
      };
      return path.endsWith(".mp4") ? { ...writer, write } : writer;
    };
    return drive;
  };
  return { begun: begun.promise, release: held.resolve };
}

type Hold = ReturnType<typeof holdVideoWrites>;

/** An album of Ada's with Ben and Cy in it, all with videos on. */
async function albumOfThree(prepare: (peer: Peer) => void = () => {}) {
  const real = await realNet();
  nets.push(real);
  const net: Net = {
    ...real,
    async peer(name, storageDir) {
      const routes = await nodeRouteServer();
      servers.set(name, routes);
      const server = Object.assign(new FakeLoopbackServer(), {
        origin: async () => routes.origin,
        registerRoute: routes.registerRoute,
      }) as unknown as PhotoStoreDeps["server"];
      const peer = await real.peer(name, storageDir, { videoSwitch: "on", server } as PeerOptions);
      prepare(peer);
      return peer;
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
  const album = await eventually(
    () => albumIn(third.store, shareKey),
    (found) => found?.role === "member" && !found.pending,
    "Cy in the album",
  );
  return { admin, joiner, third, folderId, joinerFolderId, thirdFolderId: album?.id ?? "" };
}

async function namesOn(peer: Peer): Promise<string[]> {
  const photos = await peer.store.list({ all: true });
  return photos.map((photo) => photo.name).toSorted();
}

function untilLists(peer: Peer, names: string[]): Promise<string[]> {
  const isSame = (found: string[]) => found.join() === names.join();
  return eventually(() => namesOn(peer), isSame, `${peer.name} lists ${names.join()}`, 20_000);
}

async function keyOf(admin: Peer, name: string): Promise<string> {
  const { members } = await admin.store.status();
  const found = members.find((member: SyncStatus["members"][number]) => member.name === name);
  return found?.key ?? "";
}

/** The videos a phone lists, whether it says it has them, and whether they play to the end. */
async function playable(peer: Peer) {
  const photos = await peer.store.list({ all: true });
  const videos = photos.filter((photo) => photo.video);
  return Promise.all(
    videos.map(async ({ name, url, holders }) => {
      const answer = await servers.get(peer.name)?.get(new URL(url).pathname);
      return {
        name,
        isHere: holders?.kind === "inAlbum" && holders.here,
        isWhole: answer !== undefined && MP4.equals(answer.body),
      };
    }),
  );
}

/** Drives of an album that went whose files this phone could not delete. */
function purgeFailures(peer: Peer) {
  return peer.events.filter(
    ({ event, fields }) => event === "error" && fields.where === "removeAlbumCopy.purge",
  );
}

it.each([
  { change: "its adder leaves", writer: "Ben" },
  { change: "the Admin deletes the album", writer: "Ada" },
])(
  "a video being added stops and leaves nothing when $change",
  async ({ writer }) => {
    const holds = new Map<string, Hold>();
    const album = await albumOfThree((peer) => holds.set(peer.name, holdVideoWrites(peer)));
    const { admin, joiner, third } = album;
    const isAdmin = writer === admin.name;
    const adder = isAdmin ? admin : joiner;
    const folderId = isAdmin ? album.folderId : album.joinerFolderId;
    await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 1]), album.joinerFolderId);
    await third.store.addBytes("c.jpg", new Uint8Array([9, 9, 2]), album.thirdFolderId);
    await untilLists(adder, ["a.jpg", "b.jpg", "c.jpg"]);

    const adding = adder.store.addVideo(videoOn(adder, { name: "First.mov", folderId }));
    await holds.get(writer)?.begun;
    const going = isAdmin ? adder.store.deleteAlbum(folderId) : adder.store.leaveAlbum(folderId);
    // The state changes at once; the note for the others waits for the drive.
    await new Promise((resolve) => setImmediate(resolve));
    holds.get(writer)?.release();

    const [[refused], [failed]] = await Promise.all([adding, going]);
    expect([refused?.code, failed]).toEqual([PhotoError.NOT_A_MEMBER, null]);
    await untilLists(third, isAdmin ? [] : ["a.jpg", "c.jpg"]);
    expect(await namesOn(adder)).toEqual([]);
    const unfinished = join(adder.storageDir, "video-adds");
    expect(existsSync(unfinished) ? readdirSync(unfinished) : []).toEqual([]);
    expect(purgeFailures(adder)).toEqual([]);
  },
  60_000,
);

it("videos stay whole for who stays after a Remove, and the removed phone gets no new one", async () => {
  const album = await albumOfThree();
  const { admin, joiner, third, folderId, joinerFolderId } = album;
  const [first, same] = await Promise.all([
    admin.store.addVideo(videoOn(admin, { name: "Same.mov", folderId })),
    joiner.store.addVideo(videoOn(joiner, { name: "Same.mov", folderId: joinerFolderId })),
  ]);
  expect([first[0], same[0]]).toEqual([null, null]);
  await joiner.store.addVideo(
    videoOn(joiner, { name: "Ben.mov", folderId: joinerFolderId, source: "cd" }),
  );
  // As with a photo, each has a copy of the one both added, and can delete only that one.
  await untilLists(admin, ["Ben.mov", "Same.mov", "Same.mov", "a.jpg"]);

  const [removeFailed] = await admin.store.removeMember(folderId, await keyOf(admin, "Cy"));
  expect(removeFailed).toBeNull();
  await admin.store.addVideo(videoOn(admin, { name: "New.mov", folderId, source: "ef" }));
  await untilLists(joiner, ["Ben.mov", "New.mov", "Same.mov", "Same.mov", "a.jpg"]);
  // Ben's phone follows the album, then only it can still have the bytes.
  await eventually(
    () => playable(joiner),
    (found) => found.length === 4 && found.every(({ isHere, isWhole }) => isHere && isWhole),
    "Ben to have every video",
    20_000,
  );
  await admin.stop();
  expect(await namesOn(third)).not.toContain("New.mov");
  const found = await playable(joiner);
  expect(found.toSorted((one, other) => one.name.localeCompare(other.name))).toEqual(
    ["Ben.mov", "New.mov", "Same.mov", "Same.mov"].map((name) => ({
      name,
      isHere: true,
      isWhole: true,
    })),
  );
}, 60_000);

it("a video copied from another album plays from the new one, also on a phone that is only in that one", async () => {
  const { admin, joiner, folderId } = await albumOfThree();
  const [albumFailed, own] = await admin.store.createFolder("Ada's own");
  if (albumFailed) throw albumFailed;
  const fromFolderId = own.folder.id;
  const [addFailed, video] = await admin.store.addVideo(
    videoOn(admin, { name: "First.mov", folderId: fromFolderId }),
  );
  if (addFailed) throw addFailed;

  const copied = await admin.store.copyTo(video.id, { fromFolderId, toFolderId: folderId });
  expect(copied).toEqual([null, { copied: true }]);
  // Gone from the first album: what plays now can only be the copy.
  await admin.store.remove(video.id, fromFolderId);

  await untilLists(joiner, ["First.mov", "a.jpg"]);
  expect(await playable(joiner)).toMatchObject([{ name: "First.mov", isWhole: true }]);
  await untilLists(admin, ["First.mov", "a.jpg"]);
  expect(await playable(admin)).toMatchObject([{ name: "First.mov", isWhole: true }]);
  const [seen] = (await joiner.store.list({ all: true })).filter((photo) => photo.video);
  const poster = await servers.get(joiner.name)?.get(new URL(seen?.thumbUrl ?? "").pathname);
  expect(Buffer.from(poster?.body ?? []).equals(smallPhoto())).toBe(true);
}, 60_000);

it.each([
  { first: "the third phone", last: "the Admin" },
  { first: "the Admin", last: "the third phone" },
])(
  "a Collaborator's video plays for $first, and then from there for $last once its adder is away",
  async ({ first }) => {
    const { admin, joiner: adder, third, joinerFolderId } = await albumOfThree();
    const [early, late] = first === "the Admin" ? [admin, third] : [third, admin];
    const [failure] = await adder.store.addVideo(
      videoOn(adder, { name: "First.mov", folderId: joinerFolderId }),
    );
    expect(failure).toBeNull();
    await untilLists(early, ["First.mov", "a.jpg"]);
    await untilLists(late, ["First.mov", "a.jpg"]);

    expect(await playable(early)).toMatchObject([{ name: "First.mov", isWhole: true }]);
    await eventually(
      () => playable(early),
      ([video]) => video?.isHere === true,
      `${early.name} holds the whole video`,
    );
    const lateBefore = (await late.store.list({ all: true })).find(({ video }) => video);
    expect(lateBefore?.holders).not.toMatchObject({ here: true });
    await adder.stop();

    expect(await playable(late)).toMatchObject([{ name: "First.mov", isWhole: true }]);
  },
  60_000,
);
