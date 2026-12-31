/**
 * What a computer says it did, on real Corestore, Hyperdrive and Hyperswarm on a local test DHT: the owner's
 * computer saves a video of their album, and a member's phone gets it from there while the owner's phone is off.
 */
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { readActivity } from "../../src/activity/read-activity.ts";
import type { PhotoStoreDeps } from "../../src/photo-store.ts";
import { FakeLoopbackServer } from "../fakes/fake-store-deps.ts";
import { nodeRouteServer } from "../node-video-client.ts";
import { eventually, type Net, type Peer, sharedAlbum } from "../p2p-scenarios.ts";
import { realNet } from "../real-peers.ts";
import { MP4, videoOn } from "../video-album.ts";

const WAIT = { timeout: 30_000, interval: 100 };
const TIMEOUT_MS = 180_000;

const undo: (() => Promise<unknown>)[] = [];
let net: Awaited<ReturnType<typeof realNet>>;

beforeEach(async () => {
  net = await realNet();
  undo.push(net.destroy);
});

afterEach(async () => {
  for (const step of undo.splice(0).reverse()) await step();
});

/** Starts a phone again with the routes its app plays videos from. */
async function withRoutes(phone: Peer) {
  const routes = await nodeRouteServer();
  undo.push(routes.close);
  const server = Object.assign(new FakeLoopbackServer(), {
    origin: async () => routes.origin,
    registerRoute: routes.registerRoute,
  }) as unknown as PhotoStoreDeps["server"];
  const options = { server } as Parameters<Net["peer"]>[2];
  return { routes, phone: await net.peer(phone.name, phone.storageDir, options) };
}

function activityOf(device: Peer) {
  const { store } = device;
  return readActivity({ store, friends: () => [], freeBytes: () => 5_000, now: Date.now });
}

/** Pairs `computer` to `phone` the way a person does: the computer shows a code, the phone adds it. */
async function addComputer(phone: Peer, computer: Peer): Promise<void> {
  const [shown, adding] = await Promise.all([computer.store.computers(), phone.store.computers()]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer: identity, name } = code;
  expect(adding.add({ secret, computer: identity, name })).toBeUndefined();
  await expect.poll(() => shown.read().owner?.isShutOut, WAIT).toBe(false);
}

interface HoldsOptions {
  name: string;
}

async function untilHolds(device: Peer, options: HoldsOptions): Promise<void> {
  const { name } = options;
  await eventually(
    () => device.store.list({ all: true }),
    (list) => list.some((photo) => photo.name === name && photo.holders?.here === true),
    `${device.name} holds ${name}`,
  );
}

it(
  "names the member whose phone got the video, also after a restart, until the owner removes the computer",
  { timeout: TIMEOUT_MS },
  async () => {
    const { admin, joiner, folderId } = await sharedAlbum(net, "Ben", "Cleo");
    const first = await net.peer("Mac", undefined, { isUnmetered: true });
    expect(await activityOf(first)).toBeUndefined();
    await addComputer(admin, first);
    await joiner.stop();

    const [error] = await admin.store.addVideo(videoOn(admin, { name: "clip.mov", folderId }));
    if (error) throw error;
    await untilHolds(first, { name: "clip.mov" });
    // The photo the album was made with, and the video.
    await expect.poll(async () => (await activityOf(first))?.saved, WAIT).toBe(2);
    expect((await activityOf(first))?.isPhoneConnected).toBe(true);
    const { identity: owner } = (await first.store.computers()).read().owner ?? {};
    // The owner's phone made the video, so it needs nothing from the computer.
    expect((await activityOf(first))?.sent).toEqual({ bytes: 0, people: [], others: 0 });

    // The computer starts again before anybody asks it for the video, and what it did is still there.
    await first.stop();
    const mac = await net.peer("Mac", first.storageDir, { isUnmetered: true });
    expect((await activityOf(mac))?.saved).toBe(2);
    await admin.stop();
    const { routes, phone: cleo } = await withRoutes(joiner);
    const photos = await eventually(
      () => cleo.store.list({ all: true }),
      (list) => list.some(({ name }) => name === "clip.mov"),
      "Cleo lists clip.mov",
    );
    const { url = "" } = photos.find(({ name }) => name === "clip.mov") ?? {};
    const answer = await routes.get(new URL(url).pathname);
    expect(MP4.equals(Buffer.from(answer.body))).toBe(true);

    const did = await activityOf(mac);
    expect(did?.isPhoneConnected).toBe(false);
    expect(did?.photos).toBe(2);
    expect(did?.sent.people).toEqual(["Cleo"]);
    // A block can go out twice, but every byte was sent.
    expect(did?.sent.bytes).toBeGreaterThanOrEqual(MP4.length);
    expect(did?.sent.bytes).toBeLessThan(MP4.length * 1.5);
    expect(did?.latest.map(({ kind }: { kind: string }) => kind)).toEqual(["sent", "saved"]);
    expect(did?.latest[0]).toMatchObject({ person: "Cleo", album: "Shared" });

    const ben = await net.peer("Ben", admin.storageDir, { isUnmetered: true });
    const macIdentity = (await ben.store.computers()).read().computers[0]?.identity ?? "";
    expect(owner).toBeDefined();
    await (await ben.store.computers()).shutOut({ identity: macIdentity });
    await expect.poll(() => activityOf(mac), WAIT).toBeUndefined();
  },
);
