/**
 * The Admin's phone keeps who still has to drop a deleted album, and takes a person off
 * once their phone says it did. Over the checked fake drives.
 */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import {
  addFakeNode,
  albumKeyFor,
  createFakeHub,
  setFakeNodeConnected,
} from "../fakes/fake-world.ts";
import { fakeStoreDeps, restarted, type FakeStoreDeps } from "../fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

type Phone = { deps: FakeStoreDeps; store: PhotoStore; logged: string[] };

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const logged: string[] = [];
  const log = (...parts: unknown[]) => void logged.push(JSON.stringify(parts));
  const deps = fakeStoreDeps({ hub, node, deviceName, log });
  return { deps, store: createPhotoStore(deps), logged };
}

async function away(p: Phone) {
  await p.store.close();
  setFakeNodeConnected({ hub: p.deps.hub, node: p.deps.node, connected: false });
}

async function back(p: Phone) {
  setFakeNodeConnected({ hub: p.deps.hub, node: p.deps.node, connected: true });
  p.deps = restarted(p.deps);
  p.store = createPhotoStore(p.deps);
  await p.store.ready();
}

async function restart(p: Phone) {
  await p.store.close();
  await back(p);
}

type Debug = {
  identityDrive: string;
  gone: { kind: string; shareKey: string; toDrop?: string[] }[];
};
const debugOf = (p: Phone) => p.store.debugState() as Debug;
const identityOf = (p: Phone) => debugOf(p).identityDrive;

type Listed = Record<string, { name: string; identity?: string }>;
type Saved = {
  folders: { toDrop?: Listed; lifecycle?: string }[];
  gone: { kind: string; toDrop?: Listed; dismissed?: true }[];
};
const stateFile = (p: Phone) => join(p.deps.storageDir, "justus.json");
function savedOf(target: Phone): Saved {
  const saved: Saved = JSON.parse(target.deps.fs.readFileSync(stateFile(target), "utf8"));
  return saved;
}
const deletedOf = (p: Phone) => savedOf(p).gone.find((g) => g.kind === "deletedForEveryone");
const waiting = (p: Phone) =>
  savedOf(p).gone.filter((g) => g.kind === "waitingForAdminToHearYouDeleted");
const hasAlbum = async (p: Phone, shareKey: string) =>
  (await p.store.folders()).folders.some((f) => f.shareKey === shareKey);

/** The Admin\'s own drive of an album, opened with the album key the way the app does. */
async function ownAlbumDrive(p: Phone, id: string): Promise<Drive> {
  const ns = `folder/${id}`;
  const key = await p.deps.drives.keyOf(ns);
  return p.deps.drives.openOwn(ns, { albumKey: albumKeyFor(p.deps, { driveKey: key }) });
}

/** Anna's album "Hytta" with a photo; Nils and Maya asked to join and are Members who list it. */
async function album() {
  const hub = createFakeHub();
  const anna = phone(hub, "Anna");
  const nils = phone(hub, "Nils");
  const maya = phone(hub, "Maya");
  for (const p of [anna, nils, maya]) await p.store.ready();
  const { id, shareKey, invite } = (await anna.store.createFolder("Hytta"))[1]!.folder;
  await anna.store.addBytes("a.jpg", new Uint8Array([1, 2, 3]), id);
  const keys: string[] = [];
  for (const p of [nils, maya]) {
    await p.store.ask({ code: invite!.code, owner: identityOf(anna) });
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await anna.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    keys.push(requesterKey);
    expect((await anna.store.respond(id, requesterKey, true, "member"))[0]).toBeNull();
    await until(async () => (await p.store.list({ all: true })).length === 1);
  }
  const mayaKey = keys[1];
  const mayaListed = { [mayaKey]: { name: "Maya", identity: identityOf(maya) } };
  const close = async () => {
    for (const p of [anna, nils, maya]) await p.store.close();
  };
  return { anna, nils, maya, id, shareKey, mayaKey, mayaListed, close };
}

/** Holds the Admin's delete after the note is written, with the album still being deleted. */
function holdDelete(p: Phone) {
  const release = p.deps.drives.release.bind(p.deps.drives);
  let open = () => {};
  const held = new Promise<void>((r) => (open = r));
  p.deps.drives.release = async (drive: Drive) => {
    await held;
    return release(drive);
  };
  return open;
}

/** Maya is away, Anna deletes, Nils hears and tells Anna. */
async function mayaMissedTheDelete() {
  const s = await album();
  await away(s.maya);
  expect((await s.anna.store.deleteAlbum(s.id))[0]).toBeNull();
  await until(() => Object.keys(deletedOf(s.anna)?.toDrop ?? {}).length === 1);
  return s;
}

describe("who still has to drop a deleted album", () => {
  it("lists only the member whose phone was away, also when a drop arrives mid-delete", async () => {
    const s = await album();
    await away(s.maya);
    // A delete that fails keeps no list: the next try takes a new one.
    const drive = await ownAlbumDrive(s.anna, s.id);
    const put = drive.put.bind(drive);
    drive.put = async (path: string, bytes: Uint8Array) => {
      if (path === "/deleted.json") throw new Error("no room");
      return put(path, bytes);
    };
    expect((await s.anna.store.deleteAlbum(s.id))[0]).not.toBeNull();
    expect(savedOf(s.anna).folders).toHaveLength(1);
    expect(savedOf(s.anna).folders[0]).not.toHaveProperty("toDrop");
    drive.put = put;
    const finish = holdDelete(s.anna);
    const deleted = s.anna.store.deleteAlbum(s.id);
    await until(() => waiting(s.nils).length === 0 && savedOf(s.nils).gone.length === 1);
    await until(() => Object.keys(savedOf(s.anna).folders[0]?.toDrop ?? {}).length === 1);
    expect(savedOf(s.anna).folders).toMatchObject([{ lifecycle: "deleting" }]);
    expect(savedOf(s.anna).folders[0].toDrop).toEqual(s.mayaListed);
    // Nils's message wrote nothing to the drive being cleared.
    expect(s.anna.logged.filter((l) => l.includes("copyDeleted.handled"))).toEqual([
      expect.stringContaining("no-album"),
    ]);
    finish();
    expect((await deleted)[0]).toBeNull();
    await until(() => deletedOf(s.anna) !== undefined);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    expect(debugOf(s.anna).gone).toMatchObject([
      { kind: "deletedForEveryone", toDrop: [s.mayaKey] },
    ]);

    const empty = (await s.anna.store.createFolder("Empty"))[1]!.folder;
    expect((await s.anna.store.deleteAlbum(empty.id))[0]).toBeNull();
    await until(() => debugOf(s.anna).gone.length === 2);
    const noPhones = debugOf(s.anna).gone.find((g) => g.shareKey === empty.shareKey);
    expect(noPhones).toBeDefined();
    expect(noPhones).not.toHaveProperty("toDrop");
    await s.close();
  }, 40_000);

  it("takes nobody off for a drop of another album while still deleting", async () => {
    const s = await album();
    // Held before the note is written: the list is saved and nobody has heard yet.
    const drive = await ownAlbumDrive(s.anna, s.id);
    const put = drive.put.bind(drive);
    let writeNote = () => {};
    const held = new Promise<void>((r) => (writeNote = r));
    drive.put = async (path: string, bytes: Uint8Array) => {
      if (path === "/deleted.json") await held;
      return put(path, bytes);
    };
    const deleted = s.anna.store.deleteAlbum(s.id);
    await until(() => savedOf(s.anna).folders[0]?.toDrop !== undefined);
    const listed = savedOf(s.anna).folders[0].toDrop;
    expect(Object.keys(listed ?? {})).toHaveLength(2);

    const annaId = identityOf(s.anna);
    const links = (
      s.maya.store.debugState() as { connections: { conn: number; identityKey: string | null }[] }
    ).connections.filter((c) => c.identityKey === annaId);
    expect(links.length).toBeGreaterThan(0);
    const album2 = s.anna.deps.drives.discoveryKeyOf("ab".repeat(32));
    for (const link of links) {
      s.maya.deps.network.sendAnswer(link.conn, { kind: "copyDeleted", album: album2 });
    }
    await until(() => s.anna.logged.some((l) => l.includes("copyDeleted.handled")));
    expect(s.anna.logged.some((l) => l.includes("copyDeleted.handled"))).toBe(true);
    expect(savedOf(s.anna).folders).toMatchObject([{ lifecycle: "deleting" }]);
    expect(savedOf(s.anna).folders[0].toDrop).toEqual(listed);
    writeNote();
    expect((await deleted)[0]).toBeNull();
    await s.close();
  }, 40_000);

  it("takes nobody off a deleted album for a drop of another album", async () => {
    const s = await mayaMissedTheDelete();
    await away(s.anna);
    await back(s.maya);
    await until(() => waiting(s.maya).length === 1);
    // Maya's phone now tells about some other album it deleted.
    await away(s.maya);
    const saved: {
      gone: { kind: string; shareKey: string }[];
    } = JSON.parse(s.maya.deps.fs.readFileSync(stateFile(s.maya), "utf8"));
    for (const g of saved.gone) {
      if (g.kind === "waitingForAdminToHearYouDeleted") g.shareKey = "ab".repeat(32);
    }
    s.maya.deps.fs.writeFileSync(stateFile(s.maya), JSON.stringify(saved));
    await back(s.anna);
    await back(s.maya);
    await until(() => waiting(s.maya).length === 0);
    expect(waiting(s.maya)).toEqual([]);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    await s.close();
  }, 40_000);

  it("keeps the list across the Admin's restarts, during the delete and after", async () => {
    const s = await album();
    await away(s.maya);
    holdDelete(s.anna);
    void s.anna.store.deleteAlbum(s.id);
    await until(() => Object.keys(savedOf(s.anna).folders[0]?.toDrop ?? {}).length === 1);
    expect(savedOf(s.anna).folders).toMatchObject([{ lifecycle: "deleting" }]);
    // The app stops mid-delete without closing: the held store never goes on.
    setFakeNodeConnected({ hub: s.anna.deps.hub, node: s.anna.deps.node, connected: false });
    await back(s.anna);
    await until(() => deletedOf(s.anna) !== undefined);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    await restart(s.anna);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    expect(debugOf(s.anna).gone).toMatchObject([{ toDrop: [s.mayaKey] }]);
    await s.close();
  }, 40_000);

  it("lists nobody again when everybody dropped the album before the app stopped mid-delete", async () => {
    const s = await album();
    holdDelete(s.anna);
    void s.anna.store.deleteAlbum(s.id);
    for (const p of [s.nils, s.maya]) {
      await until(() => waiting(p).length === 0 && savedOf(p).gone.length === 1);
      expect(savedOf(p).gone).toMatchObject([{ kind: "deletedByAdmin" }]);
    }
    await until(() => Object.keys(savedOf(s.anna).folders[0]?.toDrop ?? {}).length === 0);
    expect(savedOf(s.anna).folders).toMatchObject([{ lifecycle: "deleting" }]);
    // The app stops mid-delete without closing: the held store never goes on.
    setFakeNodeConnected({ hub: s.anna.deps.hub, node: s.anna.deps.node, connected: false });
    await back(s.anna);
    await until(() => deletedOf(s.anna) !== undefined);
    expect(deletedOf(s.anna)).toBeDefined();
    expect(deletedOf(s.anna)).not.toHaveProperty("toDrop");
    await s.close();
  }, 40_000);

  it("knows who each one is when the app stopped before the list was saved", async () => {
    const s = await album();
    await away(s.maya);
    // Held before the list is saved, and never goes on.
    const drive = await ownAlbumDrive(s.anna, s.id);
    const readSmall = drive.readSmall.bind(drive);
    let held = false;
    drive.readSmall = (...args: Parameters<Drive["readSmall"]>) => {
      if (args[0] !== "/members.json" || savedOf(s.anna).folders[0]?.lifecycle !== "deleting") {
        return readSmall(...args);
      }
      held = true;
      return new Promise(() => {});
    };
    void s.anna.store.deleteAlbum(s.id);
    await until(() => held);
    expect(savedOf(s.anna).folders).toMatchObject([{ lifecycle: "deleting" }]);
    expect(savedOf(s.anna).folders[0]).not.toHaveProperty("toDrop");
    setFakeNodeConnected({ hub: s.anna.deps.hub, node: s.anna.deps.node, connected: false });
    await back(s.anna);
    await until(() => Object.keys(deletedOf(s.anna)?.toDrop ?? {}).length === 1);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    await s.close();
  }, 40_000);

  it("knows a Viewer too when the app stopped before the list was saved", async () => {
    const s = await album();
    expect((await s.anna.store.makeViewer(s.id, s.mayaKey))[0]).toBeNull();
    await away(s.maya);
    const drive = await ownAlbumDrive(s.anna, s.id);
    const readSmall = drive.readSmall.bind(drive);
    let held = false;
    drive.readSmall = (...args: Parameters<Drive["readSmall"]>) => {
      if (args[0] !== "/members.json" || savedOf(s.anna).folders[0]?.lifecycle !== "deleting") {
        return readSmall(...args);
      }
      held = true;
      return new Promise(() => {});
    };
    void s.anna.store.deleteAlbum(s.id);
    await until(() => held);
    setFakeNodeConnected({ hub: s.anna.deps.hub, node: s.anna.deps.node, connected: false });
    await back(s.anna);
    await until(() => Object.keys(deletedOf(s.anna)?.toDrop ?? {}).length === 1);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    await s.close();
  }, 40_000);

  it("tells nobody about an album a member left and the Admin saw them leave", async () => {
    const s = await album();
    const own = (await s.nils.store.folders()).folders[0];
    expect((await s.nils.store.leaveAlbum(own.id))[0]).toBeNull();
    await until(() => savedOf(s.nils).gone.length === 0);
    expect(savedOf(s.nils).gone).toEqual([]);
    expect(s.nils.logged.filter((l) => l.includes("copyDeleted.noted"))).toEqual([]);
    await s.close();
  }, 40_000);

  it("lists the only member of an album", async () => {
    const s = await album();
    const nilsKey = (await s.anna.store.status()).members.find(
      (m: { name: string }) => m.name === "Nils",
    )!.key;
    expect((await s.anna.store.removeMember(s.id, nilsKey))[0]).toBeNull();
    await until(async () => (await s.anna.store.folders()).folders[0]?.shareKey !== s.shareKey);
    const moved = (await s.anna.store.folders()).folders[0].shareKey;
    await until(() => hasAlbum(s.maya, moved));
    await until(async () => (await s.anna.store.status()).members.length === 2);
    await away(s.maya);
    expect((await s.anna.store.deleteAlbum(s.id))[0]).toBeNull();
    await until(() => deletedOf(s.anna) !== undefined);
    expect(Object.values(deletedOf(s.anna)?.toDrop ?? {})).toEqual(Object.values(s.mayaListed));
    await s.close();
  }, 40_000);

  it("takes off a member who had left unseen before the delete", async () => {
    const s = await album();
    await away(s.maya);
    await away(s.anna);
    const own = (await s.nils.store.folders()).folders[0];
    expect((await s.nils.store.leaveAlbum(own.id))[0]).toBeNull();
    await away(s.nils);
    await back(s.anna);
    expect((await s.anna.store.deleteAlbum(s.id))[0]).toBeNull();
    await back(s.nils);
    await until(() => savedOf(s.nils).gone.length === 0);
    await until(() => Object.keys(deletedOf(s.anna)?.toDrop ?? {}).length === 1);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    await s.close();
  }, 40_000);

  it("clears the list once the away member's phone drops the album", async () => {
    const s = await mayaMissedTheDelete();
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    await back(s.maya);
    await until(async () => !(await hasAlbum(s.maya, s.shareKey)));
    await until(() => deletedOf(s.anna)?.toDrop === undefined && waiting(s.maya).length === 0);
    expect(await hasAlbum(s.maya, s.shareKey)).toBe(false);
    expect(deletedOf(s.anna)).toBeDefined();
    expect(deletedOf(s.anna)?.toDrop).toBeUndefined();
    expect(debugOf(s.anna).gone).toHaveLength(1);
    expect(debugOf(s.anna).gone[0]).not.toHaveProperty("toDrop");
    expect(waiting(s.maya)).toEqual([]);
    await s.close();
  }, 40_000);

  it("is told later by a phone that dropped the album while the Admin was away", async () => {
    const s = await mayaMissedTheDelete();
    await away(s.anna);
    await back(s.maya);
    await until(async () => !(await hasAlbum(s.maya, s.shareKey)));
    await until(() => waiting(s.maya).length === 1);
    expect(waiting(s.maya)).toHaveLength(1);
    await back(s.anna);
    await until(() => waiting(s.maya).length === 0);
    expect(waiting(s.maya)).toEqual([]);
    expect(deletedOf(s.anna)).toBeDefined();
    expect(deletedOf(s.anna)?.toDrop).toBeUndefined();
    await s.close();
  }, 40_000);

  it("names the phone that is off on Your albums, through a restart, until it drops the album", async () => {
    const s = await mayaMissedTheDelete();
    const line = {
      id: s.id,
      name: "Hytta",
      adminName: "the Admin",
      stillToDrop: Object.values(s.mayaListed).map((listed) => listed.name),
    };
    const shown = async (p: Phone) => (await p.store.folders()).deleted;
    expect(await shown(s.anna)).toEqual([line]);
    expect((await shown(s.nils)).map((d) => d.stillToDrop)).toEqual([undefined]);
    await restart(s.anna);
    expect(await shown(s.anna)).toEqual([line]);
    const changes: unknown[] = [];
    s.anna.deps.onChanged = (change) => void changes.push(change);
    await back(s.maya);
    await until(async () => (await shown(s.anna)).length === 0);
    expect(await shown(s.anna)).toEqual([]);
    expect(changes).toContainEqual({ cause: "remove", folderId: s.id });
    await s.close();
  }, 40_000);

  it("forgets who still has the album once the Admin dismisses the line, and still offers the note", async () => {
    const s = await mayaMissedTheDelete();
    expect((await s.anna.store.dismissAlbumNotice(s.id))[0]).toBeNull();
    expect((await s.anna.store.folders()).deleted).toEqual([]);
    await restart(s.anna);
    expect((await s.anna.store.folders()).deleted).toEqual([]);
    expect(deletedOf(s.anna)).not.toHaveProperty("toDrop");
    await back(s.maya);
    await until(async () => !(await hasAlbum(s.maya, s.shareKey)));
    expect(await hasAlbum(s.maya, s.shareKey)).toBe(false);
    await s.close();
  }, 40_000);

  it("names a connected phone only once it goes off without having dropped the album", async () => {
    const s = await album();
    const names = async () =>
      (await s.anna.store.folders()).deleted.flatMap((d) => d.stillToDrop ?? []);
    s.maya.deps.network.sendAnswer = () => {};
    expect((await s.anna.store.deleteAlbum(s.id))[0]).toBeNull();
    await until(() => Object.keys(deletedOf(s.anna)?.toDrop ?? {}).length === 1);
    expect(deletedOf(s.anna)?.toDrop).toEqual(s.mayaListed);
    expect(await names()).toEqual([]);
    const changes: unknown[] = [];
    s.anna.deps.onChanged = (change) => void changes.push(change);
    await away(s.maya);
    await until(async () => (await names()).length === 1);
    expect(await names()).toEqual(["Maya"]);
    expect(changes).toContainEqual({ cause: "remove", folderId: s.id });
    await s.close();
  }, 40_000);

  it("leaves out a person whose phone never got the album", async () => {
    const hub = createFakeHub();
    const anna = phone(hub, "Anna");
    const maya = phone(hub, "Maya");
    for (const p of [anna, maya]) await p.store.ready();
    const { id, invite } = (await anna.store.createFolder("Hytta"))[1]!.folder;
    await maya.store.ask({ code: invite!.code, owner: identityOf(anna) });
    await until(async () => (await anna.store.requests()).requests.length === 1);
    const [{ requesterKey }] = (await anna.store.requests()).requests;
    await away(maya);
    expect((await anna.store.respond(id, requesterKey, true, "member"))[0]).toBeNull();
    expect((await anna.store.deleteAlbum(id))[0]).toBeNull();
    await until(() => deletedOf(anna) !== undefined);
    expect(deletedOf(anna)).not.toHaveProperty("toDrop");
    expect((await anna.store.folders()).deleted).toEqual([]);
    await anna.store.close();
  }, 40_000);

  it("leaves out a saved entry no phone can take off, when the app stopped mid-delete", async () => {
    const scene = await album();
    await away(scene.maya);
    holdDelete(scene.anna);
    void scene.anna.store.deleteAlbum(scene.id);
    await until(() => waiting(scene.nils).length === 0 && savedOf(scene.nils).gone.length === 1);
    await until(() => Object.keys(savedOf(scene.anna).folders[0]?.toDrop ?? {}).length === 1);
    // The app stops mid-delete without closing: the held store never goes on.
    setFakeNodeConnected({
      hub: scene.anna.deps.hub,
      node: scene.anna.deps.node,
      connected: false,
    });
    // A list saved before entries needed an identity: this one can never come off.
    const saved = savedOf(scene.anna);
    saved.folders[0].toDrop = { ...saved.folders[0].toDrop, ["cd".repeat(32)]: { name: "Old" } };
    scene.anna.deps.fs.writeFileSync(stateFile(scene.anna), JSON.stringify(saved));
    await back(scene.anna);
    await until(() => deletedOf(scene.anna) !== undefined);
    expect((await scene.anna.store.folders()).deleted).toEqual([
      { id: scene.id, name: "Hytta", adminName: "the Admin", stillToDrop: ["Maya"] },
    ]);
    await scene.close();
  }, 40_000);
});
