/**
 * A video a member adds, read by the owner's phone from the owner's own computer once the
 * member is gone. Real Corestore, Hyperdrive and Hyperswarm on a local test DHT; the phone
 * reads through its own backend route, so the bytes come from the computer or not at all.
 */
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import { FakeLoopbackServer } from "./fakes/fake-store-deps.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";
import { eventually, type Net, type Peer, sharedAlbum } from "./p2p-scenarios.ts";
import { realNet } from "./real-peers.ts";
import { MP4, videoOn } from "./video-album.ts";

type PeerOptions = Parameters<Net["peer"]>[2];

const WAIT = { timeout: 30_000, interval: 100 };
/** The longest a request may run before the test calls it a hang. */
const HANG_MS = 60_000;
const RANGE = { start: 1_000, end: 70_999 };

const undo: (() => Promise<unknown>)[] = [];
let net: Net;
let servers: Map<string, NodeRouteServer>;

beforeEach(async () => {
  servers = new Map();
  const real = await realNet();
  undo.push(real.destroy);
  net = {
    ...real,
    async peer(name, storageDir, options) {
      const routes = await nodeRouteServer();
      undo.push(routes.close);
      servers.set(name, routes);
      const server = Object.assign(new FakeLoopbackServer(), {
        origin: async () => routes.origin,
        registerRoute: routes.registerRoute,
      }) as unknown as PhotoStoreDeps["server"];
      const ours = { ...options, server } as PeerOptions;
      return real.peer(name, storageDir, ours);
    },
  };
});

afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

/** Pairs `computer` to `phone` the way a person does: the computer shows a code, the phone adds it. */
async function addComputer(phone: Peer, computer: Peer): Promise<void> {
  const [shown, adding] = await Promise.all([computer.store.computers(), phone.store.computers()]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer: identity, name } = code;
  expect(adding.add({ secret, computer: identity, name })).toBeUndefined();
  await expect.poll(() => adding.read().adding?.state, WAIT).toBe("added");
  await expect.poll(() => shown.read().owner?.isShutOut, WAIT).toBe(false);
}

interface ListedAsOptions {
  name: string;
}

/** The photo with this name on the device's list, once it is there. */
async function listedAs(device: Peer, options: ListedAsOptions) {
  const { name } = options;
  const photos = await eventually(
    () => device.store.list({ all: true }),
    (list) => list.some((photo) => photo.name === name),
    `${device.name} lists ${name}`,
  );
  const photo = photos.find((candidate) => candidate.name === name);
  if (!photo) throw new Error(`no ${name} on ${device.name}`);
  return photo;
}

function routeOf(url: string): string {
  return new URL(url).pathname;
}

interface MemberAddsClipOptions {
  member: Peer;
  folderId: string;
}

/** Member B adds the clip to the shared album, and the owner's phone lists it. */
async function memberAddsClip(admin: Peer, options: MemberAddsClipOptions): Promise<void> {
  const { member, folderId } = options;
  const [error, added] = await member.store.addVideo(
    videoOn(member, { name: "clip.mov", folderId }),
  );
  if (error) throw error;
  expect(added.name).toBe("clip.mov");
  await listedAs(admin, { name: "clip.mov" });
}

describe(
  "the owner's phone reads a member's video from the owner's computer",
  { timeout: 180_000 },
  () => {
    it("gets the asked bytes from the computer after the member goes offline", async () => {
      const { admin, joiner, joinerFolderId } = await sharedAlbum(net, "Phone", "Desktop");
      const mac = await net.peer("Mac", undefined, { isUnmetered: true });
      await addComputer(admin, mac);

      await memberAddsClip(admin, { member: joiner, folderId: joinerFolderId });
      await eventually(
        () => mac.store.list({ all: true }),
        (list) => list.some((photo) => photo.name === "clip.mov" && photo.holders?.here === true),
        "the computer holds clip.mov",
      );
      await joiner.stop();

      const video = await listedAs(admin, { name: "clip.mov" });
      expect(video.holders?.here).toBe(false);
      const phoneServer = servers.get("Phone");
      const answer = await phoneServer?.get(routeOf(video.url), {
        range: `bytes=${RANGE.start}-${RANGE.end}`,
      });
      const expected = MP4.subarray(RANGE.start, RANGE.end + 1);
      expect({
        status: answer?.status,
        contentRange: answer?.headers["content-range"],
        sameBytes: answer !== undefined && Buffer.from(answer.body).equals(Buffer.from(expected)),
      }).toEqual({
        status: 206,
        contentRange: `bytes ${RANGE.start}-${RANGE.end}/${MP4.length}`,
        sameBytes: true,
      });
    });

    it("ends the request, and does not hang, when the computer never saved the clip", async () => {
      const { admin, joiner, joinerFolderId } = await sharedAlbum(net, "Phone", "Desktop");
      const mac = await net.peer("Mac", undefined, { isUnmetered: true });
      await addComputer(admin, mac);
      await mac.stop();

      await memberAddsClip(admin, { member: joiner, folderId: joinerFolderId });
      await joiner.stop();

      const video = await listedAs(admin, { name: "clip.mov" });
      expect(video.holders?.here).toBe(false);
      const phoneServer = servers.get("Phone");
      const started = Date.now();
      const request = phoneServer?.get(routeOf(video.url), {
        range: `bytes=${RANGE.start}-${RANGE.end}`,
      });
      const outcome = await Promise.race([
        request?.then((answer) => ({ status: answer.status, end: answer.end })),
        new Promise<"hang">((resolve) => setTimeout(() => resolve("hang"), HANG_MS)),
      ]);
      const seconds = ((Date.now() - started) / 1000).toFixed(1);
      process.stdout.write(`computer-never-saved: ${seconds}s ${JSON.stringify(outcome)}\n`);
      expect(outcome).not.toBe("hang");
    });
  },
);
