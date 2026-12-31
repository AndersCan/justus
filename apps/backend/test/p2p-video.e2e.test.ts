/** A video in a shared album, played by both phones through their own real backend route. */
import * as nodeFs from "node:fs";
import { type Dirent, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { SPARE_BYTES } from "../src/albums/move-space.ts";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import { spoolNameFor } from "../src/spool-name.ts";
import { writeVideo, videoBytes, type VideoAnswer } from "./contracts/video-media.contract.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { eventually, sharedAlbum, type Net, type Peer } from "./p2p-scenarios.ts";
import { realNet } from "./real-peers.ts";
import { joinAlbum, keyOf } from "./video-album.ts";

const MB = 1024 * 1024;
const BLOCK = 64 * 1024;

const undo: (() => Promise<unknown>)[] = [];
let net: Net;
let servers: Map<string, NodeRouteServer>;
/** What each phone's disk says is free; undefined: what the real one says. */
let freeBytes: number | undefined;
/** The largest video a phone fetches; undefined: the app's own limit. */
let videoFetchBytes: number | undefined;
/** The people blocked on the Admin's phone, by identity. */
const blocked = new Set<string>();
beforeEach(async () => {
  freeBytes = undefined;
  videoFetchBytes = undefined;
  blocked.clear();
  servers = new Map();
  const real = await realNet();
  undo.push(real.destroy);
  net = {
    ...real,
    async peer(name, storageDir, opts) {
      const routes = await nodeRouteServer();
      undo.push(routes.close);
      servers.set(name, routes);
      const server = Object.assign(new FakeLoopbackServer(), {
        origin: async () => routes.origin,
        registerRoute: routes.registerRoute,
      }) as unknown as PhotoStoreDeps["server"];
      const fs = {
        ...nodeFs,
        statfsSync: (dir: string) =>
          freeBytes === undefined ? nodeFs.statfsSync(dir) : { bavail: freeBytes, bsize: 1 },
      };
      function isBlocked(identity: string): boolean {
        return name === "Phone" && blocked.has(identity);
      }
      const ours = { ...opts, server, fs, videoFetchBytes, isBlocked } as typeof opts;
      return real.peer(name, storageDir, ours);
    },
  };
});
afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

interface PutVideoOptions {
  driveKey: string;
  id: string;
  size: number;
}

/** Puts a video on the phone's own drive, as adding one will. */
async function putVideo(peer: Peer, options: PutVideoOptions): Promise<void> {
  const { driveKey, id, size } = options;
  const albumKey = peer.albumKeyOf(driveKey);
  const [error, drive] = await peer.drives.open(driveKey, { timeoutMs: 5_000, albumKey });
  if (error) throw error;
  await writeVideo(drive, { path: `/photos/${id}.mp4`, data: videoBytes(size) });
}

async function listed(peer: Peer, id: string) {
  const photos = await eventually(
    () => peer.store.list({ all: true }),
    (list) => list.some((photo) => photo.id === id),
    `${peer.name} lists ${id}`,
  );
  const photo = photos.find((candidate) => candidate.id === id);
  if (!photo) throw new Error(`no ${id}`);
  return photo;
}

function routeOf(url: string): string {
  return new URL(url).pathname;
}

/** Bytes this phone's files take on the disk. */
function diskUse(peer: Peer): number {
  const entries: Dirent[] = readdirSync(peer.storageDir, { withFileTypes: true, recursive: true });
  const files = entries.filter((entry) => entry.isFile());
  return files.reduce(
    (sum, { parentPath, name }) => sum + statSync(join(parentPath, name)).blocks * 512,
    0,
  );
}

type Playing = {
  /** Resolves with how the answer ended, once the server closed it. */
  closed(): Promise<VideoAnswer["end"]>;
  /** Plays on from where it stopped reading. */
  readToEnd(): Promise<VideoAnswer>;
};

/** Starts playing and stops reading, as a paused player does. */
async function play(name: string, url: string): Promise<Playing> {
  const server = servers.get(name);
  if (!server) throw new Error(`no server for ${name}`);
  let readOn = () => {};
  const until = new Promise<void>((resolve) => {
    readOn = resolve;
  });
  let onPaused = () => {};
  const paused = new Promise<void>((resolve) => {
    onPaused = resolve;
  });
  const pause = { at: BLOCK, until, onPaused };
  const answer = server.get(routeOf(url), { range: "bytes=0-", pause });
  // An answer that ends before the pause is no video, and the next line says so.
  await Promise.race([paused, answer]);
  expect(server.open()).toBe(1);
  return {
    async closed() {
      await eventually(
        async () => server.open(),
        (open) => open === 0,
        `the answer on ${name} to end`,
      );
      readOn();
      return (await answer).end;
    },
    readToEnd() {
      readOn();
      return answer;
    },
  };
}

describe("a video in a shared album", { timeout: 60_000 }, () => {
  it("plays past the photo size limit, leaves no copy in the cache, and counts as held when whole", async () => {
    const { admin, joiner, shareKey, joinerFolderId } = await sharedAlbum(net);
    const size = 52 * MB;
    await putVideo(admin, { driveKey: shareKey, id: "clip", size });
    const video = await listed(joiner, "clip");
    expect(routeOf(video.url)).toBe(
      `/photos/${joinerFolderId}/${spoolNameFor(shareKey, "clip", ".mp4")}`,
    );
    const server = servers.get("Desktop");
    const look = await server?.get(routeOf(video.url), { range: "bytes=0-1" });
    expect([look?.status, look?.headers["content-range"]]).toEqual([206, `bytes 0-1/${size}`]);
    const whole = await server?.get(routeOf(video.url));
    expect([whole?.status, whole?.body.length]).toEqual([200, size]);
    await eventually(
      async () => joiner.events.filter((event) => event.event === "holding.marked").length,
      (marks) => marks > 0,
      "the joiner holds it",
    );
    const cached = readdirSync(join(joiner.storageDir, "cache"), { recursive: true }).map(String);
    expect(cached.filter((name) => name.includes(spoolNameFor(shareKey, "clip", ".mp4")))).toEqual(
      [],
    );
  });

  it("ends on both phones when the Admin deletes it", async () => {
    const { admin, joiner, folderId, shareKey } = await sharedAlbum(net);
    await putVideo(admin, { driveKey: shareKey, id: "clip", size: 40 * MB });
    const onJoiner = await play("Desktop", (await listed(joiner, "clip")).url);
    const onAdmin = await play("Phone", (await listed(admin, "clip")).url);
    const [error] = await admin.store.remove("clip", folderId);
    expect(error).toBeFalsy();
    expect(await onAdmin.closed()).toBe("cut");
    expect(await onJoiner.closed()).toBe("cut");
  });

  it("ends when the Admin deletes a video someone else added", async () => {
    const { admin, joiner, folderId } = await sharedAlbum(net);
    const [addError, added] = await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 9]));
    if (addError) throw addError;
    const own = await listed(joiner, added.id);
    const driveKey = own.member?.key ?? "";
    await putVideo(joiner, { driveKey, id: "clip", size: 40 * MB });
    const onAdmin = await play("Phone", (await listed(admin, "clip")).url);
    const onJoiner = await play("Desktop", (await listed(joiner, "clip")).url);
    const [error] = await admin.store.remove("clip", folderId);
    expect(error).toBeFalsy();
    expect(await onAdmin.closed()).toBe("cut");
    expect(await onJoiner.closed()).toBe("cut");
  });

  it("ends when the Admin blocks who added it, and is back after the unblock", async () => {
    const { admin, joiner } = await sharedAlbum(net);
    const [addError, added] = await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 9]));
    if (addError) throw addError;
    const { member } = await listed(joiner, added.id);
    const size = 40 * MB;
    await putVideo(joiner, { driveKey: member?.key ?? "", id: "clip", size });
    const before = await listed(admin, "clip");
    const playing = await play("Phone", before.url);

    const { identityDrive } = joiner.store.debugState() as { identityDrive: string };
    blocked.add(identityDrive);
    admin.store.blocksChanged();
    // The page lists again when a block changes.
    const whileBlocked = await admin.store.list({ all: true });
    expect(whileBlocked.map(({ id }) => id)).not.toContain("clip");
    expect(await playing.closed()).toBe("cut");
    const old = await servers.get("Phone")?.get(routeOf(before.url), { range: "bytes=0-1" });
    expect(old?.status).toBe(404);

    blocked.delete(identityDrive);
    admin.store.blocksChanged();
    const after = await listed(admin, "clip");
    const whole = await servers.get("Phone")?.get(routeOf(after.url));
    expect([whole?.status, whole?.body.length]).toEqual([200, size]);
  });

  it("ends when this phone leaves the album", async () => {
    const { admin, joiner, shareKey, joinerFolderId } = await sharedAlbum(net);
    await putVideo(admin, { driveKey: shareKey, id: "clip", size: 40 * MB });
    const playing = await play("Desktop", (await listed(joiner, "clip")).url);
    const [error] = await joiner.store.leaveAlbum(joinerFolderId);
    expect(error).toBeFalsy();
    expect(await playing.closed()).toBe("cut");
  });

  it("ends when the Admin removes this phone", async () => {
    const { admin, joiner, folderId, shareKey } = await sharedAlbum(net);
    await putVideo(admin, { driveKey: shareKey, id: "clip", size: 40 * MB });
    const playing = await play("Desktop", (await listed(joiner, "clip")).url);
    const [addError, added] = await joiner.store.addBytes("b.jpg", new Uint8Array([9, 9, 9]));
    if (addError) throw addError;
    const key = (await listed(admin, added.id)).member?.key ?? "";
    const [error] = await admin.store.removeMember(folderId, key);
    expect(error).toBeFalsy();
    expect(await playing.closed()).toBe("cut");
  });

  it("goes on for who stays when the Admin removes somebody else", async () => {
    const { admin, folderId, shareKey } = await sharedAlbum(net);
    const { peer: cy } = await joinAlbum({ net, admin, name: "Cy" });
    const size = 40 * MB;
    await putVideo(admin, { driveKey: shareKey, id: "clip", size });
    const before = await listed(cy, "clip");
    const onAdmin = await play("Phone", (await listed(admin, "clip")).url);
    const onCy = await play("Cy", before.url);
    const desktop = await keyOf(admin, "Desktop");
    const [error] = await admin.store.removeMember(folderId, desktop);
    expect(error).toBeFalsy();
    await eventually(
      () => cy.store.status(),
      ({ members }) => members.every((member: { name: string }) => member.name !== "Desktop"),
      "Cy hears of the Remove",
    );
    expect((await listed(cy, "clip")).url).toBe(before.url);
    for (const playing of [onAdmin, onCy]) {
      const { end, body } = await playing.readToEnd();
      expect([end, body.length]).toEqual(["whole", size]);
    }
  });
});

describe("a video that this phone should not fetch", { timeout: 180_000 }, () => {
  it("is refused above the limit before any of it arrives, and plays at the limit", async () => {
    videoFetchBytes = 5 * MB;
    const { admin, joiner, shareKey } = await sharedAlbum(net);
    await putVideo(admin, { driveKey: shareKey, id: "over", size: videoFetchBytes + 1 });
    await putVideo(admin, { driveKey: shareKey, id: "at", size: videoFetchBytes });
    const over = await listed(joiner, "over");
    const at = await listed(joiner, "at");
    const server = servers.get("Desktop");
    const before = diskUse(joiner);
    const refused = await server?.get(routeOf(over.url));
    expect(refused?.status).toBe(503);
    expect(diskUse(joiner) - before).toBeLessThan(MB);
    const played = await server?.get(routeOf(at.url));
    expect([played?.status, played?.body.length]).toEqual([200, videoFetchBytes]);
  });

  it("is refused while the disk has no room for it, and plays once it has", async () => {
    const { admin, joiner, shareKey } = await sharedAlbum(net);
    const size = 20 * MB;
    await putVideo(admin, { driveKey: shareKey, id: "clip", size });
    const video = await listed(joiner, "clip");
    const server = servers.get("Desktop");
    freeBytes = SPARE_BYTES + size - 1;
    const before = diskUse(joiner);
    const refused = await server?.get(routeOf(video.url));
    expect(refused?.status).toBe(507);
    expect(diskUse(joiner) - before).toBeLessThan(MB);
    freeBytes = SPARE_BYTES + size;
    const played = await server?.get(routeOf(video.url));
    expect([played?.status, played?.body.length]).toEqual([200, size]);
    freeBytes = 0;
    const again = await server?.get(routeOf(video.url), { range: "bytes=0-1" });
    expect(again?.status).toBe(206);
  });
});

interface BytesHereOfOptions {
  driveKey: string;
  id: string;
}

/** Bytes of a file of the shared album that this phone has here. */
async function bytesHereOf(peer: Peer, options: BytesHereOfOptions): Promise<number> {
  const { driveKey, id } = options;
  const albumKey = peer.albumKeyOf(driveKey);
  const [error, drive] = await peer.drives.open(driveKey, { timeoutMs: 5_000, albumKey });
  if (error) throw error;
  return drive.bytesHere(`/photos/${id}.mp4`);
}

describe("an album kept in full", { timeout: 180_000 }, () => {
  it("fetches a video nobody plays once the disk has room, and plays it with the other phone away", async () => {
    const { admin, joiner, joinerFolderId, shareKey } = await sharedAlbum(net);
    const size = 20 * MB;
    await putVideo(admin, { driveKey: shareKey, id: "clip", size });
    await listed(joiner, "clip");
    freeBytes = SPARE_BYTES + size - 1;
    const before = diskUse(joiner);
    await joiner.store.setNetwork({ mobileData: false });
    await joiner.store.setKeepAll({ folderId: joinerFolderId, isOn: true, mobileData: false });
    await eventually(
      async () => {
        await joiner.store.list({ all: true });
        return joiner.store.folders();
      },
      ({ folders }) => folders.some((folder) => folder.keepAll?.paused === "noSpace"),
      "the album says the phone is full",
    );
    expect(diskUse(joiner) - before).toBeLessThan(MB);

    freeBytes = undefined;
    await eventually(
      () => joiner.store.list({ all: true }),
      (photos) => photos.some((photo) => photo.id === "clip" && photo.holders?.here === true),
      "the video is here",
    );
    const { url } = await listed(joiner, "clip");
    await admin.store.close();
    const played = await servers.get("Desktop")?.get(routeOf(url));
    expect([played?.status, played?.body.length]).toEqual([200, size]);
  });

  it("a tapped file comes before the one under way, which then resumes where it stopped", async () => {
    const { admin, joiner, joinerFolderId, shareKey } = await sharedAlbum(net);
    const longSize = 40 * MB;
    const wantedSize = 5 * MB;
    await putVideo(admin, { driveKey: shareKey, id: "wanted", size: wantedSize });
    await putVideo(admin, { driveKey: shareKey, id: "long", size: longSize });
    await listed(joiner, "wanted");
    const long = await listed(joiner, "long");
    await joiner.store.setNetwork({ mobileData: false });
    await joiner.store.setKeepAll({ folderId: joinerFolderId, isOn: true, mobileData: false });
    await joiner.store.list({ all: true });

    const underWayDeadline = Date.now() + 60_000;
    let bytesAtTap = await bytesHereOf(joiner, { driveKey: shareKey, id: "long" });
    while (bytesAtTap === 0) {
      if (Date.now() > underWayDeadline) throw new Error("the long video never started");
      bytesAtTap = await bytesHereOf(joiner, { driveKey: shareKey, id: "long" });
    }
    expect(bytesAtTap).toBeLessThan(longSize);

    const tapped = await joiner.store.downloadFirst({
      folderId: joinerFolderId,
      photoId: "wanted",
    });
    expect(tapped[0]).toBeNull();

    const timeline: { wanted: number; long: number }[] = [];
    const finishDeadline = Date.now() + 120_000;
    for (;;) {
      const wanted = await bytesHereOf(joiner, { driveKey: shareKey, id: "wanted" });
      const longNow = await bytesHereOf(joiner, { driveKey: shareKey, id: "long" });
      timeline.push({ wanted, long: longNow });
      if (wanted === wantedSize && longNow === longSize) break;
      if (Date.now() > finishDeadline) throw new Error("the album did not finish");
    }

    const wholeAt = timeline.findIndex((sample) => sample.wanted === wantedSize);
    expect(wholeAt).toBeGreaterThanOrEqual(0);
    expect(timeline[wholeAt]?.long).toBeLessThan(longSize);
    const afterWhole = timeline.slice(wholeAt);
    const longAfterWhole = afterWhole.map((sample) => sample.long);
    expect(longAfterWhole.every((bytes) => bytes >= bytesAtTap)).toBe(true);
    expect(timeline.at(-1)).toEqual({ wanted: wantedSize, long: longSize });
    expect(long.size).toBe(longSize);
  });
});
