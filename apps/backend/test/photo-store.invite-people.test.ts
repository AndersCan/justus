/**
 * An invite to a friend names the people already in the album, on fakes. The
 * real-swarm path is in `p2p-scenarios.ts`.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import type { PeerNetwork } from "../src/ports/peer-network.ts";
import { createFakeHub, addFakeNode, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, restarted } from "./fakes/fake-store-deps.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 8_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
  expect(await done()).toBe(true);
}

/** Holds back every read of `/viewers.json` while `shut` is set. */
function gate() {
  let release = () => {};
  const held = {
    shut: undefined as Promise<void> | undefined,
    waiting: 0,
    close() {
      held.shut = new Promise<void>((r) => (release = r));
    },
    open() {
      held.shut = undefined;
      release();
    },
  };
  return held;
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const reads = gate();
  const base = fakeStoreDeps({ hub, node, deviceName });
  const opened = new Map<string, Drive>();
  const gated = new WeakSet<Drive>();
  const gateReads = (drive: Drive) => {
    opened.set(drive.key, drive);
    if (gated.has(drive)) return;
    gated.add(drive);
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (...args) => {
      if (args[0] === "/viewers.json" && reads.shut) {
        reads.waiting++;
        await reads.shut;
      }
      return readSmall(...args);
    };
  };
  const openOwn = base.drives.openOwn.bind(base.drives);
  base.drives.openOwn = async (...args: Parameters<DriveStore["openOwn"]>) => {
    const drive = await openOwn(...args);
    gateReads(drive);
    return drive;
  };
  const open = base.drives.open.bind(base.drives);
  base.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const result = await open(...args);
    if (result[1]) gateReads(result[1]);
    return result;
  };
  return { deps: base, node, reads, opened, store: createPhotoStore(base) };
}

type Phone = ReturnType<typeof phone>;

const identityOf = (p: Phone) => (p.store.debugState() as { identityDrive: string }).identityDrive;

/** Anna's "Trip" with Ben as a Collaborator and Vera as a Viewer. Kim is Anna's friend. */
async function scene() {
  const hub = createFakeHub();
  const admin = phone(hub, "Anna");
  const ben = phone(hub, "Ben");
  const vera = phone(hub, "Vera");
  const kim = phone(hub, "Kim");
  for (const p of [vera, kim]) {
    (p.deps as { isFriend?: (id: string) => boolean }).isFriend = (id) => id === identityOf(admin);
  }
  for (const p of [admin, ben, vera, kim]) await p.store.ready();
  const created = await admin.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  await joinThroughAsk(admin.store, folderId, ben.store, created[1]!.folder.shareKey);
  expect((await admin.store.offerAlbum(folderId, identityOf(vera), "reader"))[0]).toBeNull();
  await until(async () => (await vera.store.folders()).offers.length === 1);
  const card = (await vera.store.folders()).offers[0]!;
  expect((await vera.store.joinOffer(card.code, card.owner))[0]).toBeNull();
  await until(async () => {
    const m = (await admin.store.status()).members as { identity?: string }[];
    return [ben, vera].every((p) => m.some((x) => x.identity === identityOf(p)));
  });
  const offers = async () => (await kim.store.folders()).offers;
  const others = {
    count: 2,
    people: [
      // Ben joined through an ask, so the Admin lists it by its own device name.
      { name: "Ben", identity: identityOf(ben) },
      { name: "Vera", identity: identityOf(vera) },
    ],
  };
  const close = async () => {
    for (const p of [admin, ben, vera, kim]) await p.store.close();
  };
  const adminKey = created[1]!.folder.shareKey;
  return { hub, admin, ben, vera, kim, folderId, adminKey, offers, others, close };
}

const reach = (hub: ReturnType<typeof createFakeHub>, p: Phone, connected: boolean) =>
  setFakeNodeConnected({ hub, node: p.node, connected });

/** Kim's phone goes off, Anna's invite is left waiting, and nothing is delivered yet. */
async function owedInvite(s: Awaited<ReturnType<typeof scene>>) {
  await s.kim.store.close();
  reach(s.hub, s.kim, false);
  Object.assign(s.admin.deps, { offerReachMs: 50 });
  const offered = await s.admin.store.offerAlbum(s.folderId, identityOf(s.kim));
  expect(offered[1]).toEqual({ ok: true, waiting: true });
}

async function kimBack(s: Awaited<ReturnType<typeof scene>>) {
  const deps = restarted(s.kim.deps);
  s.kim.deps = deps;
  s.kim.store = createPhotoStore(deps);
  await s.kim.store.ready();
  reach(s.hub, s.kim, true);
}

describe("who is in the album, on a friend's invite", { timeout: 40_000 }, () => {
  it("names the Collaborator and the Viewer, and keeps them across a restart", async () => {
    const s = await scene();
    expect((await s.admin.store.offerAlbum(s.folderId, identityOf(s.kim)))[0]).toBeNull();
    await until(async () => (await s.offers()).length === 1);
    expect((await s.offers())[0]!.others).toEqual(s.others);
    await s.kim.store.close();
    s.kim.store = createPhotoStore(restarted(s.kim.deps));
    await s.kim.store.ready();
    expect((await s.offers())[0]!.others).toEqual(s.others);
    await s.close();
  });

  it("does not name the friend the invite goes to", async () => {
    const s = await scene();
    const sent: unknown[] = [];
    const send = s.admin.deps.network.sendAnswer.bind(s.admin.deps.network);
    s.admin.deps.network.sendAnswer = (
      ...[connId, message]: Parameters<PeerNetwork["sendAnswer"]>
    ) => {
      sent.push(message);
      return send(connId, message);
    };
    // Vera is in already, so her phone never answers and the call is left waiting.
    const offered = s.admin.store.offerAlbum(s.folderId, identityOf(s.vera));
    const offer = () => sent.find((m) => (m as { kind: string }).kind === "offer");
    await until(() => offer() !== undefined);
    expect((offer() as { others?: unknown }).others).toEqual({
      count: 1,
      people: [s.others.people[0]],
    });
    await s.close();
    await offered;
  });

  it("does not name the Admin, even when the album's list has the Admin on it", async () => {
    const s = await scene();
    const drive = s.admin.opened.get(s.adminKey)!;
    const file = JSON.parse((await drive.readSmall("/members.json", 100_000))!.toString());
    file.members[s.adminKey] = { key: s.adminKey, name: "Anna", addedAt: 1 };
    await drive.put("/members.json", Buffer.from(JSON.stringify(file)));
    expect((await s.admin.store.offerAlbum(s.folderId, identityOf(s.kim)))[0]).toBeNull();
    await until(async () => (await s.offers()).length === 1);
    expect((await s.offers())[0]!.others).toEqual(s.others);
    await s.close();
  });

  it("reads both lists as they are now, the Collaborators' list first", async () => {
    const s = await scene();
    const drive = s.admin.opened.get(s.adminKey)!;
    const read = async (path: string) =>
      JSON.parse((await drive.readSmall(path, 100_000))!.toString());
    const members = await read("/members.json");
    const viewers = await read("/viewers.json");
    const vera = Object.values(viewers.viewers as Record<string, { key: string }>)[0]!;
    members.members[vera.key] = { ...vera, name: "Vera the Collaborator" };
    const nils = "d".repeat(64);
    viewers.viewers[nils] = { key: nils, name: "Nils", addedAt: Date.now() + 60_000 };
    await drive.put("/members.json", Buffer.from(JSON.stringify(members)));
    await drive.put("/viewers.json", Buffer.from(JSON.stringify(viewers)));
    expect((await s.admin.store.offerAlbum(s.folderId, identityOf(s.kim)))[0]).toBeNull();
    await until(async () => (await s.offers()).length === 1);
    expect((await s.offers())[0]!.others).toEqual({
      count: 3,
      people: [
        s.others.people[0],
        { name: "Vera the Collaborator", identity: identityOf(s.vera) },
        { name: "Nils" },
      ],
    });
    await s.close();
  });

  it("keeps a saved invite whose list is bad, without the list", async () => {
    const s = await scene();
    expect((await s.admin.store.offerAlbum(s.folderId, identityOf(s.kim)))[0]).toBeNull();
    await until(async () => (await s.offers()).length === 1);
    await s.kim.store.close();
    const file = join(s.kim.deps.storageDir, "justus.json");
    const saved = JSON.parse(s.kim.deps.fs.readFileSync(file, "utf8"));
    saved.offers[0].others = { count: "two", people: [] };
    s.kim.deps.fs.writeFileSync(file, JSON.stringify(saved));
    s.kim.store = createPhotoStore(restarted(s.kim.deps));
    await s.kim.store.ready();
    expect(await s.offers()).toHaveLength(1);
    expect((await s.offers())[0]).not.toHaveProperty("others");
    await s.close();
  });

  it("names them on an invite that waited for the friend's phone", async () => {
    const s = await scene();
    await owedInvite(s);
    await kimBack(s);
    await until(async () => (await s.offers()).length === 1);
    expect((await s.offers())[0]!.others).toEqual(s.others);
    await s.close();
  });

  it("sends nothing when a waiting invite is taken back while the lists are read", async () => {
    const s = await scene();
    await owedInvite(s);
    s.admin.reads.close();
    await kimBack(s);
    await until(() => s.admin.reads.waiting > 0);
    expect((await s.admin.store.takeBackOffer(s.folderId, identityOf(s.kim)))[0]).toBeNull();
    s.admin.reads.open();
    await sleep(500);
    expect(await s.offers()).toEqual([]);
    await s.close();
  });

  it("sends nothing when the album is archived while the lists are read", async () => {
    const s = await scene();
    await owedInvite(s);
    s.admin.reads.close();
    await kimBack(s);
    await until(() => s.admin.reads.waiting > 0);
    expect((await s.admin.store.archiveAlbum(s.folderId))[0]).toBeNull();
    s.admin.reads.open();
    await sleep(500);
    expect(await s.offers()).toEqual([]);
    await s.close();
  });

  it("sends no waiting invite once a restart finds this phone is not the Admin", async () => {
    const s = await scene();
    await owedInvite(s);
    await s.admin.store.close();
    const file = join(s.admin.deps.storageDir, "justus.json");
    const saved = JSON.parse(s.admin.deps.fs.readFileSync(file, "utf8"));
    // The saved handover names an Admin drive that is not this phone's.
    saved.folders[0].adminChain = [s.adminKey, "e".repeat(64)];
    s.admin.deps.fs.writeFileSync(file, JSON.stringify(saved));
    s.admin.store = createPhotoStore(restarted(s.admin.deps));
    await s.admin.store.ready();
    expect((await s.admin.store.folders()).folders[0]!.role).toBe("reader");
    await kimBack(s);
    await sleep(500);
    expect(await s.offers()).toEqual([]);
    await s.close();
  });

  it("sends the new invite when links are turned off while the lists are read", async () => {
    const s = await scene();
    function code() {
      const file = join(s.admin.deps.storageDir, "justus.json");
      const saved: { folders: { invite: { code: string } }[] } = JSON.parse(
        s.admin.deps.fs.readFileSync(file, "utf8"),
      );
      return saved.folders[0].invite.code;
    }
    const before = code();
    s.admin.reads.close();
    const offered = s.admin.store.offerAlbum(s.folderId, identityOf(s.kim));
    await until(() => s.admin.reads.waiting > 0);
    expect((await s.admin.store.turnOffInvite(s.folderId))[0]).toBeNull();
    s.admin.reads.open();
    expect((await offered)[0]).toBeNull();
    await until(async () => (await s.offers()).length === 1);
    expect(code()).not.toBe(before);
    expect((await s.offers())[0]!.code).toBe(code());
    await s.close();
  });

  it("refuses a Collaborator's invite without reading the lists first", async () => {
    const s = await scene();
    const album = (await s.ben.store.folders()).folders[0]!;
    s.ben.reads.close();
    const refused = await Promise.race([
      s.ben.store.offerAlbum(album.id, identityOf(s.kim)),
      sleep(2_000).then(() => "still reading" as const),
    ]);
    s.ben.reads.open();
    expect(refused !== "still reading" && refused[0]?.code).toBe("justus.photos/not-creator");
    await s.close();
  });
});
