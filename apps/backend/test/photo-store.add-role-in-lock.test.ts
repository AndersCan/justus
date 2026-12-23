import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}

/**
 * Holds the next photo write on this phone until `release` is called. The write
 * is the one an add awaits while it holds the album lock. A phone's own photo
 * drive comes from `openOwn`, a joined album's drive from `open`; both are held.
 */
function holdingNextPhotoWrite(drives: {
  open: (...a: never[]) => Promise<unknown>;
  openOwn: (...a: never[]) => Promise<unknown>;
}) {
  const gate = {
    blockNext: false,
    reached: false,
    release: () => {},
  };
  const holdPuts = (d: { put: (key: string, ...rest: unknown[]) => Promise<unknown> }) => {
    const put = d.put.bind(d);
    d.put = async (key: string, ...rest: unknown[]) => {
      if (gate.blockNext && key.startsWith("/photos/")) {
        gate.blockNext = false;
        gate.reached = true;
        await new Promise<void>((r) => {
          gate.release = r;
        });
      }
      return put(key, ...rest);
    };
  };
  const open = drives.open.bind(drives) as (...a: unknown[]) => Promise<[unknown, unknown]>;
  (drives as { open: unknown }).open = async (...args: unknown[]) => {
    const [error, drive] = await open(...args);
    if (drive) holdPuts(drive as never);
    return [error, drive];
  };
  const openOwn = drives.openOwn.bind(drives) as (...a: unknown[]) => Promise<unknown>;
  (drives as { openOwn: unknown }).openOwn = async (...args: unknown[]) => {
    const drive = await openOwn(...args);
    if (drive) holdPuts(drive as never);
    return drive;
  };
  return gate;
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  const gate = holdingNextPhotoWrite(deps.drives as never);
  return { deps, node, gate, store: createPhotoStore(deps) };
}
type Phone = ReturnType<typeof phone>;

const trip = async (p: Phone) => (await p.store.folders()).folders.find((f) => f.name === "Trip");

async function scene() {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  for (const p of [ada, ben]) await p.store.ready();
  const created = await ada.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  const benKey = await joinThroughAsk(ada.store, folderId, ben.store, shareKey);
  await until(async () => (await trip(ben))?.role === "member");
  // Ben's phone names the album by its own id, not Ada's.
  const benTrip = await trip(ben);
  if (!benTrip) throw new Error("Ben has no Trip album");
  const benFolderId = benTrip.id;
  return { hub, ada, ben, folderId, benFolderId, benKey };
}

/**
 * Ben's first add holds the album lock inside its photo write. A second add
 * from Ben then waits for that lock. While it waits, `change` takes Ben's
 * rights away. The waiting add must be refused and write nothing.
 */
interface AddWaitingWhileOptions {
  benHasHeard: (ben: Phone) => Promise<boolean>;
}

async function addWaitingWhile(
  change: (ada: Phone, folderId: string, benKey: string) => Promise<unknown>,
  options: AddWaitingWhileOptions,
) {
  const s = await scene();
  expect((await s.ben.store.setActive(s.benFolderId))[0]).toBeNull();
  s.ben.gate.blockNext = true;
  const first = s.ben.store.addBytes("first.jpg", new Uint8Array([1, 1, 1, 1]), s.benFolderId);
  await until(() => s.ben.gate.reached);
  const waiting = s.ben.store.addBytes("second.jpg", new Uint8Array([2, 2, 2, 2]), s.benFolderId);
  await sleep(300);
  await change(s.ada, s.folderId, s.benKey);
  await until(() => options.benHasHeard(s.ben));
  s.ben.gate.release();
  await first;
  const [error] = await waiting;
  expect(error?.code).toBe(PhotoError.NOT_A_MEMBER);
  const names = (await s.ben.store.list()).map((p: { name?: string }) => p.name);
  expect(names).not.toContain("second.jpg");
  for (const p of [s.ada, s.ben]) await p.store.close();
}

describe("an add waiting for the album lock re-checks Ben's rights", () => {
  it("refuses when Ben is removed while the add waits", async () => {
    await addWaitingWhile((ada, folderId, benKey) => ada.store.removeMember(folderId, benKey), {
      benHasHeard: async (ben) => (await trip(ben))?.notice?.kind === "removed",
    });
  }, 30_000);

  it("refuses when Ben is made a viewer while the add waits", async () => {
    await addWaitingWhile((ada, folderId, benKey) => ada.store.makeViewer(folderId, benKey), {
      benHasHeard: async (ben) => (await trip(ben))?.role === "reader",
    });
  }, 30_000);
});
