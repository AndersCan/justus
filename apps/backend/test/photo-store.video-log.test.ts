/** What the log says about a video: it can be sent to us, so nothing in it may tell whose video it was. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import type { P2pLog } from "../src/p2p-log.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { FakeLoopbackServer, fakeStoreDeps, type FakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { nodeRouteServer, type NodeRouteServer } from "./node-video-client.ts";

const FIXTURES = fileURLToPath(new URL("../../../packages/core/fixtures/video/", import.meta.url));
const POSTER = Buffer.concat([Buffer.from("ffd8ff", "hex"), Buffer.alloc(320, 0x61)]);
const SHA256 = createHash("sha256").update("the picked file").digest("hex");

let server: NodeRouteServer;
let lines: string[];

/** The fake server of the other tests, with routes that a client can really read. */
class ServedLoopback extends FakeLoopbackServer {
  override registerRoute(...route: Parameters<NodeRouteServer["registerRoute"]>) {
    return server.registerRoute(...route);
  }
}

beforeEach(async () => {
  server = await nodeRouteServer();
  lines = [];
  for (const method of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation(
      (...said) => void lines.push(JSON.stringify(said)),
    );
  }
});
afterEach(async () => {
  vi.restoreAllMocks();
  await server.close();
});

function writeDown(...event: Parameters<P2pLog>) {
  lines.push(JSON.stringify(event));
}

async function phoneWithAlbum() {
  const served = new ServedLoopback();
  const deps = fakeStoreDeps({ videoSwitch: "on", server: served, log: writeDown });
  const store = createPhotoStore(deps);
  await store.ready();
  await store.createFolder("Grandma turns 90");
  return { deps, store };
}

function requestOn(deps: FakeStoreDeps, fixture: string) {
  const path = join(deps.cacheDir, "shrunk.mp4");
  const poster = join(deps.cacheDir, "shrunk.jpg");
  deps.fs.writeFileSync(path, readFileSync(join(FIXTURES, fixture)));
  deps.fs.writeFileSync(poster, POSTER);
  const source = { name: "Oslo hospital.mov", sha256: SHA256, size: 9_000_000 };
  return { path, poster, quality: "default", source };
}

/** Everything that tells whose video it was, or opens the album. */
function expectNoSecrets(deps: FakeStoreDeps) {
  const said = lines.join("\n").toLowerCase();
  const keys = [...deps.node.replicas.keys()];
  expect(keys.length).toBeGreaterThan(0);
  const secrets = ["oslo hospital", "grandma", SHA256, "earth", deps.cacheDir, ...keys];
  expect(secrets.filter((secret) => said.includes(secret.toLowerCase()))).toEqual([]);
}

it("adding and playing a video logs no name, place, path or key", async () => {
  const { deps, store } = await phoneWithAlbum();
  const [failure, added] = await store.addVideo(requestOn(deps, "clean.mp4"));
  expect(failure).toBeNull();
  const played = await server.get(new URL(added?.url ?? "", "http://phone").pathname);
  expect(played.status).toBe(200);
  expect(lines.some((line) => line.includes("video.add"))).toBe(true);
  expectNoSecrets(deps);
});

it("a video refused for the place inside it logs neither the place nor the name", async () => {
  const { deps, store } = await phoneWithAlbum();
  const [failure] = await store.addVideo(requestOn(deps, "udta-location.mp4"));
  expect(failure).not.toBeNull();
  expect(lines.some((line) => line.includes("video.add"))).toBe(true);
  expectNoSecrets(deps);
});

it("a note that cannot be removed after the add is logged without its path, which holds the album's key", async () => {
  const { deps, store } = await phoneWithAlbum();
  const remove = deps.fs.rmSync.bind(deps.fs);
  deps.fs.rmSync = (...[path, options]: Parameters<typeof remove>) => {
    if (String(path).includes("video-adds")) {
      const refused = new Error(`EACCES: permission denied, rm '${String(path)}'`);
      throw Object.assign(refused, { code: "EACCES" });
    }
    remove(path, options);
  };
  const [failure] = await store.addVideo(requestOn(deps, "clean.mp4"));
  expect(failure).toBeNull();
  expect(lines.some((line) => line.includes("video.end") && line.includes("EACCES"))).toBe(true);
  expectNoSecrets(deps);
});
