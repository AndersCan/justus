/** A Viewer's ask to add photos reaches the Admin's phone over the Viewer's own drive. */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import { DRIVE_PATH_ADD_ASK, removeAddAsk } from "../src/membership/add-ask.ts";
import {
  albumKeyFor,
  createFakeHub,
  addFakeNode,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver } from "./fakes/handed-over-album.ts";
import { doraInAdasAlbum, turnOff, turnOn } from "./fakes/limited-phone.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(done: () => boolean | Promise<boolean>, ms = 4_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { deps, store: createPhotoStore(deps) };
}

/** A phone's own drive in the album's namespace, opened with the album key the way the phone opens it. */
interface OwnAlbumDriveOptions {
  namespace: string;
  /** The Viewer's own folder record id on this phone (ids differ per phone). */
  folderId: string;
}
async function ownAlbumDrive(
  deps: ReturnType<typeof phone>["deps"],
  options: OwnAlbumDriveOptions,
) {
  const { namespace, folderId } = options;
  const driveKey = await deps.drives.keyOf(namespace);
  return deps.drives.openOwn(namespace, { albumKey: albumKeyFor(deps, { driveKey, folderId }) });
}

type Person = { key: string; askedToAdd?: number };
const askOf = async (store: { status(): Promise<{ members: unknown[] }> }, key: string) =>
  ((await store.status()).members as Person[]).find((m) => m.key === key)?.askedToAdd;

describe("a Viewer asks to add photos", () => {
  it("reaches the Admin's phone, and still shows on the Viewer's phone after it restarts", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    await ada.store.ready();
    await ben.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await ada.store.setActive(created.id);
    const benFolder = (await ben.store.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!;
    await ben.store.setActive(benFolder.id);

    const asked = await ben.store.askToAddPhotos(benFolder.id);
    expect(asked[0]).toBeNull();
    const askedAt = asked[1]!.askedAt;
    await sleep(5);
    expect((await ben.store.askToAddPhotos(benFolder.id))[1]!.askedAt).toBe(askedAt);
    await until(async () => (await askOf(ada.store, benKey)) !== undefined);
    expect(await askOf(ada.store, benKey)).toBe(askedAt);

    await ben.store.close();
    const back = createPhotoStore(restarted(ben.deps));
    await back.ready();
    expect(
      (await back.folders()).folders.find((f) => f.shareKey === created.shareKey)?.askedToAdd,
    ).toBe(askedAt);
    await back.close();
    await ada.store.close();
  }, 30_000);

  it("is refused for the Admin and never shown on a Collaborator's phone", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const cy = phone(hub, "Cy");
    const ben = phone(hub, "Ben");
    for (const p of [ada, cy, ben]) await p.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    await joinThroughAsk(ada.store, created.id, cy.store, created.shareKey);
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await ada.store.setActive(created.id);
    const cyFolder = (await cy.store.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!;
    await cy.store.setActive(cyFolder.id);
    const benFolder = (await ben.store.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!;
    await ben.store.setActive(benFolder.id);

    expect((await ada.store.askToAddPhotos(created.id))[0]?.code).toBe(
      "justus.photos/already-enrolled",
    );
    expect((await ben.store.askToAddPhotos(benFolder.id))[0]).toBeNull();
    await until(async () => (await askOf(ada.store, benKey)) !== undefined);
    await sleep(800);
    expect(await askOf(ada.store, benKey)).toBeDefined();
    expect(await askOf(cy.store, benKey)).toBeUndefined();
    for (const p of [ada, cy, ben]) await p.store.close();
  }, 30_000);

  it("is refused with invalid-role for a Viewer the Admin removed", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    await ada.store.ready();
    await ben.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    const benFolder = (await ben.store.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!;
    await ada.store.setActive(created.id);
    await ben.store.setActive(benFolder.id);
    expect((await ada.store.removeMember(created.id, benKey))[0]).toBeNull();
    await until(async () =>
      (await ben.store.folders()).folders.some(
        (f) => f.id === benFolder.id && f.notice !== undefined,
      ),
    );

    expect((await ben.store.askToAddPhotos(benFolder.id))[0]?.code).toBe(
      "justus.photos/invalid-role",
    );
    for (const p of [ada, ben]) await p.store.close();
  }, 30_000);

  it("tells the Admin's phone to read status again, as the web does on a push", async () => {
    const hub = createFakeHub();
    const seen: Array<number | undefined> = [];
    let benKey = "";
    const adaNode = addFakeNode(hub);
    setFakeNodeConnected({ hub, node: adaNode, connected: true });
    const adaStore: ReturnType<typeof createPhotoStore> = createPhotoStore(
      fakeStoreDeps({
        hub,
        node: adaNode,
        deviceName: "Ada",
        server: new FakeLoopbackServer(),
        onChanged: () => {
          if (!benKey) return;
          void adaStore.status().then((s) => {
            seen.push((s.members as Person[]).find((m) => m.key === benKey)?.askedToAdd);
          });
        },
      }),
    );
    const ben = phone(hub, "Ben");
    await adaStore.ready();
    await ben.store.ready();
    const created = (await adaStore.createFolder("Summer"))[1]!.folder;
    const key = await joinThroughAsk(adaStore, created.id, ben.store, created.shareKey);
    expect((await adaStore.makeViewer(created.id, key))[0]).toBeNull();
    await adaStore.setActive(created.id);
    const benFolder = (await ben.store.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!;
    await ben.store.setActive(benFolder.id);
    await sleep(1_500);
    benKey = key;

    const asked = (await ben.store.askToAddPhotos(benFolder.id))[1]!.askedAt;
    await until(() => seen.includes(asked), 6_000);
    expect(seen).toContain(asked);
    for (const p of [ben.store, adaStore]) await p.close();
  }, 30_000);

  interface LeftOfAskOptions {
    selfNs: string;
    folderId: string;
  }
  /** What Ben's phone still keeps of his ask: the saved album record and the file on his drive. */
  /** The namespace of the Viewer's own drive in the album: an ask-joined member keeps its own (`selfNs`). */
  function selfNsOf(deps: ReturnType<typeof phone>["deps"], shareKey: string) {
    return /"selfNs":"([^"]*)"/.exec(savedState(deps))?.[1] ?? `member/${shareKey}`;
  }
  async function leftOfAsk(deps: ReturnType<typeof phone>["deps"], options: LeftOfAskOptions) {
    const drive = await ownAlbumDrive(deps, {
      namespace: options.selfNs,
      folderId: options.folderId,
    });
    return {
      saved: savedState(deps).includes('"askedToAdd"'),
      onDrive: (await drive.readSmall(DRIVE_PATH_ADD_ASK, 4096)) !== undefined,
    };
  }
  function savedFiles(deps: ReturnType<typeof phone>["deps"]) {
    const files: string[] = [];
    for (const file of deps.fs.readdirSync(deps.storageDir)) {
      if (file.endsWith(".json")) files.push(join(deps.storageDir, file));
    }
    return files;
  }
  function savedState(deps: ReturnType<typeof phone>["deps"]) {
    const texts: string[] = [];
    for (const file of savedFiles(deps)) texts.push(deps.fs.readFileSync(file, "utf8"));
    return texts.join("\n");
  }

  /** Ben is a Viewer of Ada's album and has asked; her phone has read the ask. */
  async function benHasAsked() {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    await ada.store.ready();
    await ben.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    await ada.store.setActive(created.id);
    const benFolder = (await ben.store.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!;
    await ben.store.setActive(benFolder.id);
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await until(async () => (await mine(ben.store, benFolder.id))?.role === "reader");
    expect((await mine(ben.store, benFolder.id))?.role).toBe("reader");
    expect((await ben.store.askToAddPhotos(benFolder.id))[0]).toBeNull();
    await until(async () => (await askOf(ada.store, benKey)) !== undefined);
    const selfNs = selfNsOf(ben.deps, created.shareKey);
    function left(deps = ben.deps) {
      return leftOfAsk(deps, { selfNs, folderId: benFolder.id });
    }
    expect(await left()).toEqual({ saved: true, onDrive: true });
    return { hub, ada, ben, benKey, albumId: created.id, benFolderId: benFolder.id, selfNs, left };
  }
  const mine = async (store: ReturnType<typeof createPhotoStore>, id: string) =>
    (await store.folders()).folders.find((f) => f.id === id);

  it("is forgotten once the Viewer is let in, so after Make Viewer a second ask reaches the Admin", async () => {
    const { ada, ben, benKey, albumId, benFolderId } = await benHasAsked();
    const first = (await mine(ben.store, benFolderId))!.askedToAdd!;
    const roleOnBen = async () => (await mine(ben.store, benFolderId))?.role;

    expect((await ada.store.makeMember(albumId, benKey))[0]).toBeNull();
    await until(async () => (await roleOnBen()) === "member");
    expect(await roleOnBen()).toBe("member");
    expect((await ada.store.makeViewer(albumId, benKey))[0]).toBeNull();
    await until(async () => (await roleOnBen()) === "reader");
    expect(await roleOnBen()).toBe("reader");
    await sleep(1_500);
    expect((await mine(ben.store, benFolderId))?.askedToAdd).toBeUndefined();
    expect(await askOf(ada.store, benKey)).toBeUndefined();

    const second = (await ben.store.askToAddPhotos(benFolderId))[1]!.askedAt;
    expect(second).toBeGreaterThan(first);
    await until(async () => (await askOf(ada.store, benKey)) === second);
    expect(await askOf(ada.store, benKey)).toBe(second);

    expect((await ada.store.makeMember(albumId, benKey))[0]).toBeNull();
    await until(async () => (await roleOnBen()) === "member");
    expect((await ada.store.makeViewer(albumId, benKey))[0]).toBeNull();
    await until(async () => (await roleOnBen()) === "reader");
    await ben.store.close();
    const back = createPhotoStore(restarted(ben.deps));
    await back.ready();
    expect((await mine(back, benFolderId))?.role).toBe("reader");
    expect((await mine(back, benFolderId))?.askedToAdd).toBeUndefined();
    await back.close();
    await ada.store.close();
  }, 30_000);

  it("is forgotten when the Viewer is let in while their phone is off", async () => {
    const { hub, ada, ben, benKey, albumId, benFolderId } = await benHasAsked();
    await ben.store.close();
    expect((await ada.store.makeMember(albumId, benKey))[0]).toBeNull();

    const deps = restarted(ben.deps);
    const back = createPhotoStore(deps);
    await back.ready();
    expect((await mine(back, benFolderId))?.role).toBe("member");
    const shareKey = (await mine(back, benFolderId))!.shareKey;
    expect(
      await leftOfAsk(deps, { selfNs: selfNsOf(deps, shareKey), folderId: benFolderId }),
    ).toEqual({
      saved: false,
      onDrive: false,
    });
    expect((await ada.store.makeViewer(albumId, benKey))[0]).toBeNull();
    await until(async () => (await mine(back, benFolderId))?.role === "reader");
    await sleep(1_500);
    expect((await mine(back, benFolderId))?.askedToAdd).toBeUndefined();
    expect(await askOf(ada.store, benKey)).toBeUndefined();
    await back.close();
    await ada.store.close();
  }, 30_000);

  it("is forgotten on the phone of a Viewer the Admin removes", async () => {
    const { ada, ben, benKey, albumId, benFolderId, left } = await benHasAsked();
    expect((await ada.store.removeMember(albumId, benKey))[0]).toBeNull();
    await until(async () => (await mine(ben.store, benFolderId))?.notice !== undefined);
    await sleep(100);
    expect(await left()).toEqual({ saved: false, onDrive: false });
    await ben.store.close();
    await ada.store.close();
  }, 30_000);

  it("is forgotten when the Viewer is handed the album, and at start-up by an Admin who still has it saved", async () => {
    const { ada, ben, benKey, albumId, benFolderId, left } = await benHasAsked();
    // The earlier version let the Viewer add photos first, then handed the album on.
    expect((await ada.store.makeMember(albumId, benKey))[0]).toBeNull();
    await until(async () => (await mine(ben.store, benFolderId))?.role === "member");
    await handOver({ from: ada, to: ben, folderId: albumId });

    const { deps, store: back } = ben;
    await until(async () => (await mine(back, benFolderId))?.role === "creator", 15_000);
    expect((await mine(back, benFolderId))?.role).toBe("creator");
    await sleep(100);
    expect(await left(deps)).toEqual({ saved: false, onDrive: false });
    await back.close();

    // As an app from before the ask was ever cleared left it.
    for (const file of savedFiles(ben.deps)) {
      const text = ben.deps.fs.readFileSync(file, "utf8");
      ben.deps.fs.writeFileSync(
        file,
        text.replaceAll('"role":"creator"', '"role":"creator","askedToAdd":5'),
      );
    }
    const later = restarted(deps);
    expect(savedState(later)).toContain('"askedToAdd":5');
    const again = createPhotoStore(later);
    await again.ready();
    expect(savedState(later)).not.toContain('"askedToAdd"');
    await again.close();
    await ada.store.close();
  }, 30_000);

  it("is not kept when the Viewer is let in while their ask is still being written", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    await ada.store.ready();
    await ben.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    await ada.store.setActive(created.id);
    const id = (await ben.store.folders()).folders.find((f) => f.shareKey === created.shareKey)!.id;
    await ben.store.setActive(id);
    const role = async () => (await mine(ben.store, id))?.role;
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await until(async () => (await role()) === "reader");
    const drive = await ownAlbumDrive(ben.deps, {
      namespace: selfNsOf(ben.deps, created.shareKey),
      folderId: id,
    });
    const put = drive.put.bind(drive);
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writing = false;
    drive.put = (async (...args: Parameters<typeof put>) => {
      await put(...args);
      if (args[0] !== DRIVE_PATH_ADD_ASK) return;
      writing = true;
      await held;
    }) as typeof drive.put;

    const asking = ben.store.askToAddPhotos(id);
    await until(() => writing);
    expect(writing).toBe(true);
    expect((await ada.store.makeMember(created.id, benKey))[0]).toBeNull();
    await until(async () => (await role()) === "member");
    expect(await role()).toBe("member");
    await sleep(100);
    release();
    await asking;
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await until(async () => (await role()) === "reader");
    expect(await role()).toBe("reader");
    expect((await mine(ben.store, id))?.askedToAdd).toBeUndefined();
    await ben.store.close();
    await ada.store.close();
  }, 30_000);

  it("is not kept when the drive refuses the ask", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    await ada.store.ready();
    await ben.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    await ada.store.setActive(created.id);
    const id = (await ben.store.folders()).folders.find((f) => f.shareKey === created.shareKey)!.id;
    await ben.store.setActive(id);
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await until(async () => (await mine(ben.store, id))?.role === "reader");
    const drive = await ownAlbumDrive(ben.deps, {
      namespace: selfNsOf(ben.deps, created.shareKey),
      folderId: id,
    });
    const put = drive.put.bind(drive);
    drive.put = (async (...args: Parameters<typeof put>) => {
      if (args[0] === DRIVE_PATH_ADD_ASK) throw new Error("drive is closed");
      return put(...args);
    }) as typeof drive.put;
    const asked = await ben.store.askToAddPhotos(id);
    expect(asked[0]).not.toBeNull();
    expect((await mine(ben.store, id))?.askedToAdd).toBeUndefined();
    await ben.store.close();
    await ada.store.close();
  }, 30_000);

  it("logs a drive that refuses to drop the ask when the Viewer is let in", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const events: Array<{ event: string; fields: Record<string, unknown> }> = [];
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    const benDeps = fakeStoreDeps({
      hub,
      node,
      deviceName: "Ben",
      server: new FakeLoopbackServer(),
      log: (e: { event: string; fields: Record<string, unknown> }) => events.push(e),
    });
    const ben = { deps: benDeps, store: createPhotoStore(benDeps) };
    await ada.store.ready();
    await ben.store.ready();
    const created = (await ada.store.createFolder("Summer"))[1]!.folder;
    const benKey = await joinThroughAsk(ada.store, created.id, ben.store, created.shareKey);
    await ada.store.setActive(created.id);
    const id = (await ben.store.folders()).folders.find((f) => f.shareKey === created.shareKey)!.id;
    await ben.store.setActive(id);
    const role = async () => (await mine(ben.store, id))?.role;
    expect((await ada.store.makeViewer(created.id, benKey))[0]).toBeNull();
    await until(async () => (await role()) === "reader");
    const drive = await ownAlbumDrive(ben.deps, {
      namespace: selfNsOf(ben.deps, created.shareKey),
      folderId: id,
    });
    drive.del = (async () => {
      throw new Error("drive is closed");
    }) as typeof drive.del;
    expect((await ada.store.makeMember(created.id, benKey))[0]).toBeNull();
    await until(() => events.some((e) => e.fields.where === "addAsk.remove"));
    expect(events.find((e) => e.fields.where === "addAsk.remove")).toMatchObject({
      event: "error",
      fields: { where: "addAsk.remove", err: "drive is closed" },
    });
    await ben.store.close();
    await ada.store.close();
  }, 30_000);
});

describe("removing an ask from a drive", () => {
  it("answers with no error, also when there is no ask to remove", async () => {
    const paths: string[] = [];
    const drive = {
      del: async (path: string) => {
        paths.push(path);
      },
    } as unknown as Parameters<typeof removeAddAsk>[0];
    expect(await removeAddAsk(drive)).toEqual([null, undefined]);
    expect(paths).toEqual([DRIVE_PATH_ADD_ASK]);
  });

  it("returns the reason when the drive refuses", async () => {
    const drive = {
      del: async () => {
        throw new Error("drive is closed");
      },
    } as unknown as Parameters<typeof removeAddAsk>[0];
    expect(await removeAddAsk(drive)).toEqual([{ reason: "drive is closed" }, null]);
  });
});

it("an ask that arrives a moment after the news of it still reaches the Admin's phone", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  expect((await ada.store.makeViewer(id, doraKey))[0]).toBeNull();
  await turnOff(ada);
  const unread = new Set([DRIVE_PATH_ADD_ASK]);
  const adaAgain = await turnOn(ada, { devices: true, unread });
  const [album] = (await dora.store.folders()).folders;
  async function hasAsked(): Promise<boolean> {
    const [refused] = await dora.store.askToAddPhotos(album?.id ?? "");
    return refused === null;
  }
  await expect.poll(hasAsked, { timeout: 5_000 }).toBe(true);
  // Ada's phone looks 400 ms after the change, and the ask is not there yet.
  await sleep(1_500);
  expect(await askOf(adaAgain.store, doraKey)).toBeUndefined();

  unread.clear();

  await expect.poll(() => askOf(adaAgain.store, doraKey), { timeout: 5_000 }).toBeDefined();
  await Promise.all([adaAgain, dora].map((each) => each.store.close()));
}, 20_000);
