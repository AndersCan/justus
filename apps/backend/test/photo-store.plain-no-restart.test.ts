/**
 * A No to a plain join request (no invite link) is kept in the album record, so
 * a restart does not list it again. A new ask from the same phone (a different time) is listed.
 */
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import { describe, expect, it } from "vite-plus/test";
import {
  type FakeStoreDeps,
  fakeStoreDeps,
  peerPhone,
  restarted,
} from "./fakes/fake-store-deps.ts";
import type { Files } from "../src/ports/files.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { join } from "node:path";

interface BuildStoreOptions {
  hub: FakeHub;
  deps?: Partial<FakeStoreDeps>;
}

function buildStore(name: string, options: BuildStoreOptions) {
  const full = fakeStoreDeps({ hub: options.hub, deviceName: name, ...options.deps });
  return { store: createPhotoStore(full), deps: full };
}

interface Built {
  store: { debugState(): Record<string, unknown> };
}

function identityOf(built: Built) {
  return String(built.store.debugState().identityDrive);
}

interface UntilOptions {
  ms?: number;
}

async function until(
  done: () => boolean | Promise<boolean>,
  options: UntilOptions = {},
): Promise<void> {
  const limit = options.ms ?? 2_000;
  for (let waited = 0; waited < limit && !(await done()); waited += 10) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

interface OpenDriveOptions {
  key: string;
}

interface OpenableStore {
  deps: FakeStoreDeps;
}

async function openDrive(built: OpenableStore, options: OpenDriveOptions): Promise<Drive> {
  const [err, drive] = await built.deps.drives.open(options.key, { timeoutMs: 1_000 });
  if (err || !drive) throw err ?? new Error("drive did not open");
  return drive;
}

async function scenario() {
  const hub = createFakeHub();
  const admin = buildStore("Admin", { hub });
  const joiner = buildStore("Joiner", { hub });
  await Promise.all([admin.store.ready(), joiner.store.ready()]);
  const created = await admin.store.createFolder("Trip");
  const folder = created[1]?.folder;
  if (!folder) throw new Error("folder was not created");
  const outboxKey = identityOf(joiner);
  return {
    hub,
    admin,
    joiner,
    folderId: folder.id,
    adminTopic: admin.deps.drives.discoveryKeyOf(identityOf(admin)),
    outbox: await openDrive(joiner, { key: outboxKey }),
    outboxKey,
  };
}
type Scenario = Awaited<ReturnType<typeof scenario>>;

interface SavedFolderDeps {
  fs: Files;
  storageDir: string;
}

function savedFile(deps: SavedFolderDeps) {
  return JSON.parse(String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8")));
}

/** Files plain asks in the joiner's outbox, keyed by requester, as the joiner's phone does. */
async function fileAsks(scene: Scenario, asks: Record<string, number>) {
  const shareKey = savedFile(scene.admin.deps).folders[0].shareKey;
  const requests = Object.fromEntries(
    Object.entries(asks).map(([requesterKey, requestedAt]) => [
      requesterKey,
      { requesterKey, requesterName: "Joiner", shareKey, folderName: "Trip", requestedAt },
    ]),
  );
  await scene.outbox.put("/requests.json", Buffer.from(JSON.stringify({ version: 1, requests })));
}

async function connect(scene: Scenario) {
  const phone = peerPhone(scene.hub, { identityKey: scene.outboxKey });
  phone.meet(scene.adminTopic);
  await until(() => phone.events.some((e) => e.type === "identified"));
  return phone;
}

/** Restarts the Admin's store on the same files and node. */
async function restartAdmin(scene: Scenario) {
  await scene.admin.store.close();
  const deps = restarted(scene.admin.deps);
  const store = createPhotoStore(deps);
  await store.ready();
  return { ...scene, admin: { store, deps } };
}

const KEY = "1".repeat(64);
const OTHER = "2".repeat(64);

describe("a No to a plain join request survives a restart", () => {
  it("decline, restart the store: not listed", async () => {
    const scene = await scenario();
    await fileAsks(scene, { [KEY]: 1_000 });
    await connect(scene);
    await until(async () => (await scene.admin.store.requests()).requests.length === 1);
    await scene.admin.store.respond(scene.folderId, KEY, false);
    expect((await scene.admin.store.requests()).requests).toEqual([]);

    const back = await restartAdmin(scene);
    // A second ask from another phone proves the outbox was read after the restart.
    await fileAsks(scene, { [KEY]: 1_000, [OTHER]: 2_000 });
    await connect(back);
    await until(async () => (await back.admin.store.requests()).requests.length === 1);
    const listed = (await back.admin.store.requests()).requests;
    expect(listed.map((r) => r.requesterKey)).toEqual([OTHER]);
    await back.admin.store.close();
    await scene.joiner.store.close();
  });

  it("decline, restart the store, they ask again: listed", async () => {
    const scene = await scenario();
    await fileAsks(scene, { [KEY]: 1_000 });
    await connect(scene);
    await until(async () => (await scene.admin.store.requests()).requests.length === 1);
    await scene.admin.store.respond(scene.folderId, KEY, false);

    const back = await restartAdmin(scene);
    await fileAsks(scene, { [KEY]: 3_000 });
    await connect(back);
    await until(async () => (await back.admin.store.requests()).requests.length === 1);
    const listed = (await back.admin.store.requests()).requests;
    expect(listed.map((r) => r.requestedAt)).toEqual([3_000]);
    await back.admin.store.close();
    await scene.joiner.store.close();
  });

  it("an old record without the saved No loads and lists the ask", async () => {
    const scene = await scenario();
    await fileAsks(scene, { [KEY]: 1_000 });
    await connect(scene);
    await until(async () => (await scene.admin.store.requests()).requests.length === 1);
    await scene.admin.store.respond(scene.folderId, KEY, false);

    const file = savedFile(scene.admin.deps);
    delete file.folders[0].deniedAsks;
    scene.admin.deps.fs.writeFileSync(
      join(scene.admin.deps.storageDir, "justus.json"),
      JSON.stringify(file),
    );

    const back = await restartAdmin(scene);
    await connect(back);
    await until(async () => (await back.admin.store.requests()).requests.length === 1);
    const listed = (await back.admin.store.requests()).requests;
    expect(listed.map((r) => r.requesterKey)).toEqual([KEY]);
    await back.admin.store.close();
    await scene.joiner.store.close();
  });

  it("an accept clears the saved No, so the file no longer keeps it", async () => {
    const scene = await scenario();
    await fileAsks(scene, { [KEY]: 1_000 });
    await connect(scene);
    await until(async () => (await scene.admin.store.requests()).requests.length === 1);
    await scene.admin.store.respond(scene.folderId, KEY, false);

    const back = await restartAdmin(scene);
    await fileAsks(scene, { [KEY]: 3_000 });
    await connect(back);
    await until(async () => (await back.admin.store.requests()).requests.length === 1);
    await back.admin.store.respond(back.folderId, KEY, true);
    expect(savedFile(back.admin.deps).folders[0].deniedAsks).toBeUndefined();
    await back.admin.store.close();
    await scene.joiner.store.close();
  });

  it("drops invalid saved No entries on load, and saves only the valid ones", async () => {
    const scene = await scenario();
    const file = savedFile(scene.admin.deps);
    file.folders[0].deniedAsks = { "not-hex": 1_000, [KEY]: "1000" };
    scene.admin.deps.fs.writeFileSync(
      join(scene.admin.deps.storageDir, "justus.json"),
      JSON.stringify(file),
    );

    const back = await restartAdmin(scene);
    await fileAsks(back, { [OTHER]: 2_000 });
    await connect(back);
    await until(async () => (await back.admin.store.requests()).requests.length === 1);
    await back.admin.store.respond(back.folderId, OTHER, false);
    expect(savedFile(back.admin.deps).folders[0].deniedAsks).toEqual({ [OTHER]: 2_000 });
    await back.admin.store.close();
    await scene.joiner.store.close();
  });
});
