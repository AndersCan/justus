/**
 * A photo store's dependencies on the contract-checked fakes (`fake-world.ts`).
 * Devices share drives only when they share a `hub`.
 */
import * as nodeCrypto from "node:crypto";
import * as nodePath from "node:path";
import { join, posix } from "node:path";
import { Writable } from "node:stream";
import type { PeerEvent, PeerNetwork } from "../../src/ports/peer-network.ts";
import type { PhotoStore, PhotoStoreDeps } from "../../src/photo-store.ts";
import type { Files } from "../../src/ports/files.ts";
import { createFakeFiles } from "./fake-files.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  createFakePeerNetwork,
  setFakeNodeConnected,
  type FakeHub,
  type FakeNode,
} from "./fake-world.ts";

/** In-memory LoopbackServer. Routes are recorded so tests can assert mounts. */
export class FakeLoopbackServer {
  private routes = new Map<string, string>();
  async mount(route: string, target: string): Promise<void> {
    this.routes.set(route, target);
  }
  async unmount(route: string): Promise<void> {
    this.routes.delete(route);
  }
  async origin(): Promise<string> {
    return "http://localhost:0";
  }
  async url(path: string): Promise<string> {
    return `http://localhost:0${path}`;
  }
  token(): string {
    return "";
  }
  async credentials(): Promise<{
    origin: string;
    port: number;
    token: string;
    bootstrap: string;
  }> {
    return { origin: "http://localhost:0", port: 0, token: "", bootstrap: "" };
  }
  mountDir(_prefix: string, _dirPath: string, _opts?: { public?: boolean }): void {}
  onConnection(_handler: unknown): void {}
  private handlers = new Map<string, (req: unknown, res: unknown) => void>();
  registerRoute(method: string, path: string, handler: unknown): void {
    this.handlers.set(`${method} ${path}`, handler as (req: unknown, res: unknown) => void);
    this.routes.set(path, `${method} route`);
  }
  /** Load a registered GET route the way the WebView would. */
  async getForTest(
    path: string,
  ): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
    const handler = this.handlers.get(`GET ${path.split("?")[0]}`);
    if (!handler) return { status: 404, headers: {}, body: Buffer.alloc(0) };
    const chunks: Buffer[] = [];
    let status = 0;
    let headers: Record<string, string> = {};
    const res = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      },
    }) as Writable & { writeHead(s: number, h: Record<string, string>): void };
    res.writeHead = (s, h) => {
      status = s;
      headers = h;
    };
    const done = new Promise<void>((resolve) => res.on("finish", () => resolve()));
    handler({ method: "GET", url: path, headers: {} }, res);
    await done;
    return { status, headers, body: Buffer.concat(chunks) };
  }
  push(_frame: Uint8Array): boolean {
    return false;
  }
  close(_cb?: (err?: Error | null) => void): void {}
  routesForTest(): Map<string, string> {
    return this.routes;
  }
}

export type FakeStoreDeps = PhotoStoreDeps & { hub: FakeHub; node: FakeNode };

let storageCount = 0;

/** A photo store's deps on the checked fakes; its `cacheDir` exists. Devices share drives only when they share `hub`. */
export function fakeStoreDeps(
  overrides: Partial<PhotoStoreDeps> & { hub?: FakeHub; node?: FakeNode } = {},
): FakeStoreDeps {
  const hub = overrides.hub ?? createFakeHub();
  let node = overrides.node;
  if (!node) {
    node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
  }
  const files: Files = overrides.fs ?? createFakeFiles();
  storageCount += 1;
  const storageDir = overrides.storageDir ?? join(posix.sep, `justus-fake-${storageCount}`);
  files.mkdirSync(storageDir, { recursive: true });
  const deps = {
    storageDir,
    cacheDir: join(storageDir, "cache"),
    server: new FakeLoopbackServer(),
    deviceName: "Tester",
    onChanged: () => {},
    seedOnEmpty: false,
    fs: files,
    path: nodePath as unknown as typeof import("bare-path"),
    crypto: nodeCrypto as unknown as typeof import("bare-crypto"),
    drives: createFakeDriveStore({ hub, node }),
    network: createFakePeerNetwork({ hub, node }),
    ...overrides,
    hub,
    node,
  } as FakeStoreDeps;
  deps.fs.mkdirSync(deps.cacheDir, { recursive: true });
  return deps;
}

/** Same storage, node and options; a fresh drive store and network, as after an app restart. */
export function restarted(deps: FakeStoreDeps): FakeStoreDeps {
  const { hub, node } = deps;
  return fakeStoreDeps({
    ...deps,
    drives: createFakeDriveStore({ hub, node }),
    network: createFakePeerNetwork({ hub, node }),
  });
}

/**
 * The same phone, restarted on a drive store that cannot make album keys: an album from before
 * album keys cannot move to its first key at start, so it stays plain. For tests of what a plain
 * album still does.
 */
export function keepsAlbumsPlain(deps: FakeStoreDeps): FakeStoreDeps {
  const keyless: FakeStoreDeps["drives"] = Object.create(deps.drives);
  keyless.newAlbumKey = () => [new Error("this phone makes no album keys"), null];
  return { ...deps, drives: keyless };
}

/** Another phone's network, started with `identityKey`; `meet(topic)` joins it client-only, so it connects to whoever serves `topic`. */
export function peerPhone(
  hub: FakeHub,
  opts: { identityKey: string; protocol?: number; legacy?: boolean },
): { network: PeerNetwork; events: PeerEvent[]; meet(topic: string): void } {
  const network = createFakePeerNetwork({ hub, legacy: opts.legacy });
  const events: PeerEvent[] = [];
  network.start(opts.identityKey, (e) => events.push(e), opts.protocol);
  return { network, events, meet: (topic) => network.join(topic, { server: false }) };
}

/** Makes `joiner` a Member of the Admin's album the way the app does now: the
 * joiner asks with the Admin's invite code and identity, the Admin accepts
 * that ask as a Member (which seals the album key to the joiner), and the
 * joiner's folder then opens with that key. Returns the joiner's member key
 * (its drive key in that album), which the Admin lists as a member. */
export async function joinThroughAsk(
  admin: PhotoStore,
  folderId: string,
  joiner: PhotoStore,
  shareKey: string,
  choice: { keepAll?: { mobileData: boolean; skipsBigVideos?: true } } = {},
): Promise<string> {
  const code = (await admin.folders()).folders.find((f) => f.id === folderId)!.invite!.code;
  const owner = (admin.debugState() as { identityDrive: string }).identityDrive;
  const asked = await joiner.ask({ code, owner, ...choice });
  if (asked[0]) throw asked[0];

  const joinerIdentity = joiner.identity();
  let requesterKey = "";
  await until(async () => {
    const { requests } = await admin.requests();
    const mine = requests.find((r) => r.requesterIdentity === joinerIdentity);
    requesterKey = mine?.requesterKey ?? "";
    return requesterKey !== "";
  }, "the Admin to see the join request");
  const approved = await admin.respond(folderId, requesterKey, true, "member");
  if (approved[0]) throw approved[0];

  let driveKey = "";
  await until(async () => {
    const folder = (await joiner.folders()).folders.find(
      (f) => f.shareKey === shareKey && f.role === "member",
    );
    driveKey = folder?.driveKey ?? "";
    return driveKey !== "";
  }, "the joiner to open the album as a member");
  return driveKey;
}

/** Makes `joiner` a Member of the Admin's album; the same as `joinThroughAsk`, the only way into an album now. */
export async function joinAsMember(
  admin: PhotoStore,
  folderId: string,
  joiner: PhotoStore,
  shareKey: string,
): Promise<string> {
  return joinThroughAsk(admin, folderId, joiner, shareKey);
}

/** Polls every 20 ms for up to 10 s; throws naming `what` if it never holds. */
async function until(check: () => Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
