/**
 * The Admin's Not now: the Viewer's ask is put away on the Admin's drive, the
 * Viewer's phone reads it there, and the Viewer can ask again as a new ask.
 * Phones on the checked fakes share one hub.
 */
import { describe, it, expect } from "vite-plus/test";
import { ErrorCode } from "@ekrooh/bare/core";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { Files } from "../src/ports/files.ts";
import { join } from "node:path";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver } from "./fakes/handed-over-album.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 8_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { deps, node, store: createPhotoStore(deps) };
}
type Phone = ReturnType<typeof phone>;

type Member = { key: string; askedToAdd?: number; askPutAway?: boolean };
const memberOf = async (p: Phone, key: string) =>
  ((await p.store.status()).members as Member[]).find((m) => m.key === key);
const trip = async (p: Phone) => (await p.store.folders()).folders.find((f) => f.name === "Trip");

interface SavedStateOptions {
  storageDir: string;
  fs: Files;
}

function savedState(options: SavedStateOptions) {
  const texts: string[] = [];
  for (const file of options.fs.readdirSync(options.storageDir)) {
    if (file.endsWith(".json")) {
      texts.push(options.fs.readFileSync(join(options.storageDir, file), "utf8"));
    }
  }
  return texts.join("\n");
}

/** Ada's "Trip", with Ben a Viewer who has asked to add photos. */
async function scene() {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  const cy = phone(hub, "Cy");
  for (const p of [ada, ben, cy]) await p.store.ready();
  const created = (await ada.store.createFolder("Trip"))[1]!.folder;
  const folderId = created.id;
  const benKey = await joinAsMember(ada.store, folderId, ben.store, created.shareKey);
  const cyKey = await joinAsMember(ada.store, folderId, cy.store, created.shareKey);
  expect((await ada.store.makeViewer(folderId, benKey))[0]).toBeNull();
  await ada.store.setActive(folderId);
  const benFolder = (await ben.store.folders()).folders.find(
    (f) => f.shareKey === created.shareKey,
  )!;
  await ben.store.setActive(benFolder.id);
  const asked = await ben.store.askToAddPhotos(benFolder.id);
  expect(asked[0]).toBeNull();
  const askedAt = asked[1]!.askedAt;
  await until(async () => (await memberOf(ada, benKey))?.askedToAdd === askedAt);
  const close = async () => {
    for (const p of [ada, ben, cy]) await p.store.close();
  };
  return { hub, ada, ben, cy, folderId, benKey, cyKey, askedAt, close };
}

describe("the Admin puts a Viewer's ask away", () => {
  it("shows as put away on the Admin's phone and on the Viewer's phone", async () => {
    const s = await scene();
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();

    const adaSees = await memberOf(s.ada, s.benKey);
    expect(adaSees).toMatchObject({ askPutAway: true });
    expect(adaSees?.askedToAdd).toBeUndefined();

    await until(async () => (await trip(s.ben))?.askPutAway === true);
    expect((await trip(s.ben))?.askedToAdd).toBe(s.askedAt);
    await s.close();
  });

  it("is refused for a Viewer, an unknown album, a bad key and a stale or non-Viewer ask", async () => {
    const s = await scene();
    const refused = async (folderId: string, key: string, askedAt: number) =>
      (await s.ada.store.putAskAway(folderId, key, askedAt))[0]?.code;

    expect(
      (await s.ben.store.putAskAway((await trip(s.ben))!.id, s.benKey, s.askedAt))[0]?.code,
    ).toBe(PhotoError.NOT_CREATOR);
    expect(await refused("no-such-album", s.benKey, s.askedAt)).toBe(PhotoError.FOLDER_NOT_FOUND);
    expect(await refused(s.folderId, "not-a-key", s.askedAt)).toBe(PhotoError.INVALID_KEY);
    expect(await refused(s.folderId, s.benKey, s.askedAt - 1)).toBe("justus.photos/ask-gone");
    expect(await refused(s.folderId, s.cyKey, s.askedAt)).toBe("justus.photos/ask-gone");

    expect((await memberOf(s.ada, s.benKey))?.askedToAdd).toBe(s.askedAt);
    await s.close();
  });

  it("Not now pushes a change on the Admin's phone, and the Viewer's phone pushes one when it reads the note", async () => {
    const s = await scene();
    const adaPushes: unknown[] = [];
    const benPushes: unknown[] = [];
    s.ada.deps.onChanged = (c: unknown) => void adaPushes.push(c);
    s.ben.deps.onChanged = (c: unknown) => void benPushes.push(c);
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    expect(adaPushes).toContainEqual({ cause: "enroll", folderId: s.folderId });
    const benFolderId = (await trip(s.ben))!.id;
    await until(async () => (await trip(s.ben))?.askPutAway === true);
    await until(() =>
      benPushes.some(
        (c) => JSON.stringify(c) === JSON.stringify({ cause: "enroll", folderId: benFolderId }),
      ),
    );
    await s.close();
  });

  it("putting away a second Viewer's ask keeps the first one put away", async () => {
    const s = await scene();
    expect((await s.ada.store.makeViewer(s.folderId, s.cyKey))[0]).toBeNull();
    await until(async () => (await trip(s.cy))?.role === "reader");
    const cyAsked = await s.cy.store.askToAddPhotos((await trip(s.cy))!.id);
    expect(cyAsked[0]).toBeNull();
    const cyAt = cyAsked[1]!.askedAt;
    await until(async () => (await memberOf(s.ada, s.cyKey))?.askedToAdd === cyAt);

    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    expect((await s.ada.store.putAskAway(s.folderId, s.cyKey, cyAt))[0]).toBeNull();
    expect(await memberOf(s.ada, s.benKey)).toMatchObject({ askPutAway: true });
    expect(await memberOf(s.ada, s.cyKey)).toMatchObject({ askPutAway: true });
    await sleep(500);
    expect((await trip(s.ben))?.askPutAway).toBe(true);
    await s.close();
  }, 30_000);

  it("Ben's phone reads a put-away note that reached it while the app was closed", async () => {
    const s = await scene();
    await s.ben.store.close();
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    await sleep(500);
    await s.ada.store.close();
    await s.cy.store.close();
    const deps = restarted(s.ben.deps);
    const ben = { ...s.ben, deps, store: createPhotoStore(deps) };
    await ben.store.ready();
    await until(async () => (await trip(ben))?.askPutAway === true, 6_000);
    await ben.store.close();
  }, 30_000);

  it("Let clears the put-away ask on the Viewer's phone", async () => {
    const s = await scene();
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    await until(async () => (await trip(s.ben))?.askPutAway === true);

    expect((await s.ada.store.makeMember(s.folderId, s.benKey))[0]).toBeNull();
    await until(async () => (await trip(s.ben))?.askPutAway === undefined);
    expect((await trip(s.ben))?.askPutAway).toBeUndefined();
    await s.close();
  });

  it("asking again after Not now is a newer ask, shown again as one card", async () => {
    const s = await scene();
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    await until(async () => (await trip(s.ben))?.askPutAway === true);

    const again = await s.ben.store.askToAddPhotos((await trip(s.ben))!.id);
    expect(again[0]).toBeNull();
    const askedAgain = again[1]!.askedAt;
    expect(askedAgain).toBeGreaterThan(s.askedAt);
    expect((await trip(s.ben))?.askPutAway).toBeUndefined();
    expect(savedState(s.ben.deps)).not.toContain('"askPutAway"');

    await until(async () => (await memberOf(s.ada, s.benKey))?.askedToAdd === askedAgain);
    expect((await memberOf(s.ada, s.benKey))?.askPutAway).toBeUndefined();
    await s.close();
  });

  it("is not carried to the next Admin, who shows the Viewer's ask as a new card", async () => {
    const s = await scene();
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    await until(async () => (await trip(s.ben))?.askPutAway === true);

    await handOver({ from: s.ada, to: s.cy, folderId: s.folderId });
    await until(async () => (await trip(s.cy))?.role === "creator");
    expect(await memberOf(s.cy, s.benKey)).toMatchObject({ askedToAdd: s.askedAt });
    expect((await memberOf(s.cy, s.benKey))?.askPutAway).toBeUndefined();
    await until(async () => (await trip(s.ben))?.askPutAway === undefined);
    await s.close();
  }, 30_000);
});

/** Wraps every drive a phone opens, so `patch` can change what its reads and writes do. */
function patchDrives(
  deps: ReturnType<typeof fakeStoreDeps>,
  patch: (drive: { readSmall: unknown; put: unknown }) => void,
) {
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.open = (async (...args: unknown[]) => {
    const res = await (open as (...a: unknown[]) => Promise<[unknown, unknown]>)(...args);
    if (res[1]) patch(res[1] as { readSmall: unknown; put: unknown });
    return res;
  }) as typeof deps.drives.open;
}

describe("the Viewer's ask again, failure path", () => {
  it("a failed save of the ask again puts back both the ask and the put-away mark", async () => {
    const s = await scene();
    expect((await s.ada.store.putAskAway(s.folderId, s.benKey, s.askedAt))[0]).toBeNull();
    await until(async () => (await trip(s.ben))?.askPutAway === true);
    await s.ben.store.close();

    const deps = restarted(s.ben.deps);
    patchDrives(deps, (drive) => {
      const put = drive.put as (...a: unknown[]) => Promise<unknown>;
      drive.put = async (...a: unknown[]) => {
        if (a[0] === "/add-photos-ask.json") throw new Error("disk full");
        return put(...a);
      };
    });
    const ben = { ...s.ben, store: createPhotoStore(deps) };
    await ben.store.ready();
    const [failed] = await ben.store.askToAddPhotos((await trip(ben))!.id);
    expect(failed?.code).toBe(ErrorCode.HOST_ERROR);
    expect(await trip(ben)).toMatchObject({ askedToAdd: s.askedAt, askPutAway: true });
    await ben.store.close();
    await s.ada.store.close();
    await s.cy.store.close();
  }, 30_000);
});
