/** The Admin's phone gives each person one colour seat and every phone reports the same one. */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(done: () => boolean | Promise<boolean>, ms = 3_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server });
  return { node, deps, store: createPhotoStore(deps) };
}

type P = ReturnType<typeof phone>;
/** The share key the Admin shows now; a move changes it. */
const shareKeyNow = async (store: P["store"], folderId: string) =>
  (await store.folders()).folders.find((f) => f.id === folderId)!.shareKey;

/** Seat by person: "admin" or the joiner's drive key. */
const seats = async (p: P) =>
  Object.fromEntries(
    (await p.store.status()).members.map((m: { key: string; admin: boolean; color?: number }) => [
      m.admin ? "admin" : m.key,
      m.color,
    ]),
  );

interface DeeJoinsOptions {
  admin: P["store"];
  folderId: string;
  shareKey: string;
}

/** Dee joins the album after everybody else; answers her drive's key there. */
async function deeJoins(hub: ReturnType<typeof createFakeHub>, options: DeeJoinsOptions) {
  const { admin, folderId, shareKey } = options;
  const dee = phone(hub, "Dee");
  await dee.store.ready();
  const key = await joinThroughAsk(admin, folderId, dee.store, shareKey);
  await dee.store.close();
  return key;
}

async function album() {
  const hub = createFakeHub();
  const admin = phone(hub, "Anna");
  const nils = phone(hub, "Nils");
  const ben = phone(hub, "Ben");
  const vera = phone(hub, "Vera");
  for (const p of [admin, nils, ben, vera]) await p.store.ready();
  const created = await admin.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  const keys: Record<string, string> = {};
  for (const [name, p] of [
    ["nils", nils],
    ["ben", ben],
    ["vera", vera],
  ] as const) {
    keys[name] = await joinThroughAsk(admin.store, folderId, p.store, shareKey);
  }
  // Names reach the Admin's phone with each person's device record.
  await until(async () => {
    const m = (await admin.store.status()).members;
    return m.length === 4 && m.every((x: { identity?: string }) => x.identity !== undefined);
  });
  const close = async () => {
    for (const p of [admin, nils, ben, vera]) await p.store.close();
  };
  return { hub, admin, nils, ben, vera, folderId, shareKey, keys, close };
}

describe("colour seats", () => {
  it("gives the Admin 0 and each person the lowest free seat in the order they joined", async () => {
    const s = await album();
    expect(await seats(s.admin)).toEqual({
      admin: 0,
      [s.keys.nils]: 1,
      [s.keys.ben]: 2,
      [s.keys.vera]: 3,
    });
    await s.close();
  });

  it("shows the same seats on a Collaborator's phone", async () => {
    const s = await album();
    const want = { admin: 0, [s.keys.nils]: 1, [s.keys.ben]: 2, [s.keys.vera]: 3 };
    await until(async () => JSON.stringify(await seats(s.ben)) === JSON.stringify(want));
    expect(await seats(s.ben)).toMatchObject({ admin: 0, [s.keys.nils]: 1, [s.keys.vera]: 3 });
    expect((await seats(s.ben))[s.keys.ben]).toBe(2);
    await s.close();
  });

  it("keeps a seat through Make Viewer and Make Collaborator, and a newcomer gets the next one", async () => {
    const s = await album();
    expect((await s.admin.store.makeViewer(s.folderId, s.keys.ben))[0]).toBeNull();
    expect((await seats(s.admin))[s.keys.ben]).toBe(2);
    expect((await s.admin.store.makeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    expect((await seats(s.admin))[s.keys.ben]).toBe(2);
    const dee = phone(s.hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(s.admin.store, s.folderId, dee.store, s.shareKey);
    expect((await seats(s.admin))[deeKey]).toBe(4);
    await dee.store.close();
    await s.close();
  });

  it("does not hand a Viewer's seat to the next Collaborator", async () => {
    const s = await album();
    expect((await s.admin.store.makeViewer(s.folderId, s.keys.ben))[0]).toBeNull();
    const dee = phone(s.hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(s.admin.store, s.folderId, dee.store, s.shareKey);
    expect((await seats(s.admin))[deeKey]).toBe(4);
    await dee.store.close();
    await s.close();
  });

  it("frees a seat when a person leaves: the next accept takes it and the others keep theirs", async () => {
    const s = await album();
    const benFolder = (await s.ben.store.folders()).folders[0]!;
    expect((await s.ben.store.leaveAlbum(benFolder.id))[0]).toBeNull();
    await until(
      async () => !((await seats(s.admin)) as object as Record<string, unknown>)[s.keys.ben],
    );
    const dee = phone(s.hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(s.admin.store, s.folderId, dee.store, s.shareKey);
    expect(await seats(s.admin)).toEqual({
      admin: 0,
      [s.keys.nils]: 1,
      [deeKey]: 2,
      [s.keys.vera]: 3,
    });
    await dee.store.close();
    await s.close();
  });

  it("fills a Viewer's seat on boot, writes /viewers.json and tells the screen", async () => {
    const s = await album();
    expect((await s.admin.store.makeViewer(s.folderId, s.keys.ben))[0]).toBeNull();
    const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    let [, drive] = await s.admin.deps.drives.open(folder.driveKey, {
      timeoutMs: 1_000,
      albumKey: albumKeyFor(s.admin.deps, { driveKey: folder.driveKey }),
    });
    const read = async (path: string) =>
      JSON.parse(Buffer.from((await drive!.readSmall(path, 1 << 20))!).toString());
    const viewers = await read("/viewers.json");
    delete viewers.viewers[s.keys.ben].color;
    await drive!.put("/viewers.json", Buffer.from(JSON.stringify(viewers)));
    await s.admin.store.close();

    const deps2 = restarted(s.admin.deps);
    const pushed: unknown[] = [];
    deps2.onChanged = (e: unknown) => void pushed.push(e);
    const again = createPhotoStore(deps2);
    await again.ready();
    [, drive] = await deps2.drives.open(folder.driveKey, {
      timeoutMs: 1_000,
      albumKey: albumKeyFor(deps2, { driveKey: folder.driveKey }),
    });
    await until(async () => (await read("/viewers.json")).viewers[s.keys.ben].color === 2);
    expect((await read("/viewers.json")).viewers[s.keys.ben].color).toBe(2);
    await sleep(300);
    const filledEnrolls = pushed.filter((e) => (e as { cause: string }).cause === "enroll").length;
    expect((await seats({ store: again } as P))[s.keys.ben]).toBe(2);
    // The filled seat is the one the next person is kept away from.
    const key = await deeJoins(s.hub, { ...s, admin: again });
    expect((await seats({ store: again } as P))[key]).toBe(4);
    await again.close();

    // A boot with nothing to fill pushes fewer changes: the fill told the screen.
    const deps3 = restarted(deps2);
    let quietEnrolls = 0;
    deps3.onChanged = (e: { cause: string }) => void (e.cause === "enroll" && quietEnrolls++);
    const quiet = createPhotoStore(deps3);
    await quiet.ready();
    await sleep(300);
    // The fill tells the screen with a seat change of its own.
    expect(filledEnrolls).toBe(quietEnrolls + 1);
    await quiet.close();
    await s.nils.store.close();
    await s.ben.store.close();
    await s.vera.store.close();
  });

  it("does not give a new person a Viewer's seat", async () => {
    const s = await album();
    expect((await s.admin.store.makeViewer(s.folderId, s.keys.ben))[0]).toBeNull();
    const key = await deeJoins(s.hub, { ...s, admin: s.admin.store });
    expect((await seats(s.admin))[key]).toBe(4);
    await s.close();
  });

  it("gives a new person the lowest free seat", async () => {
    const s = await album();
    const key = await deeJoins(s.hub, { ...s, admin: s.admin.store });
    expect((await seats(s.admin))[key]).toBe(4);
    await s.close();
  });

  it("fills seats once for an album from before seats, and writes nothing the second time", async () => {
    const s = await album();
    const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    const [, drive] = await s.admin.deps.drives.open(folder.driveKey, {
      timeoutMs: 1_000,
      albumKey: albumKeyFor(s.admin.deps, { driveKey: folder.driveKey }),
    });
    const read = async (d: Drive) =>
      JSON.parse(Buffer.from((await d.readSmall("/members.json", 1 << 20))!).toString());
    const members = await read(drive!);
    // Joins can land in the same millisecond: give them a fixed order.
    const order = [s.keys.nils, s.keys.ben, s.keys.vera];
    for (const m of Object.values(members.members) as {
      key: string;
      addedAt: number;
      color?: number;
    }[]) {
      delete m.color;
      m.addedAt = 1000 + order.indexOf(m.key);
    }
    await drive!.put("/members.json", Buffer.from(JSON.stringify(members)));
    await s.admin.store.close();

    const deps2 = restarted(s.admin.deps);
    const again = createPhotoStore(deps2);
    await again.ready();
    const [, drive2] = await deps2.drives.open(folder.driveKey, {
      timeoutMs: 1_000,
      albumKey: albumKeyFor(deps2, { driveKey: folder.driveKey }),
    });
    await until(async () => (await read(drive2!)).members[s.keys.vera].color === 3);
    const filled = await read(drive2!);
    expect(
      Object.fromEntries(
        Object.values(filled.members as Record<string, { key: string; color: number }>).map((m) => [
          m.key,
          m.color,
        ]),
      ),
    ).toEqual({ [s.keys.nils]: 1, [s.keys.ben]: 2, [s.keys.vera]: 3 });
    await again.close();

    // A restart with every seat filled writes neither list.
    const deps3 = restarted(deps2);
    const writes: string[] = [];
    const watch = (drive: Drive) => {
      const put = drive.put.bind(drive);
      drive.put = async (path: string, bytes: Uint8Array) => {
        writes.push(path);
        return put(path, bytes);
      };
      return drive;
    };
    const realOpen = deps3.drives.open.bind(deps3.drives);
    deps3.drives.open = async (...args: Parameters<typeof realOpen>) => {
      const [openErr, drive] = await realOpen(...args);
      return openErr ? [openErr, null] : [null, watch(drive)];
    };
    const realOwn = deps3.drives.openOwn.bind(deps3.drives);
    deps3.drives.openOwn = async (...args: Parameters<typeof realOwn>) =>
      watch(await realOwn(...args));
    const third = createPhotoStore(deps3);
    await third.ready();
    await sleep(300);
    expect(writes).toContain("/device.json");
    expect(writes.filter((p) => p === "/members.json" || p === "/viewers.json")).toEqual([]);
    await third.close();
    await s.nils.store.close();
    await s.ben.store.close();
    await s.vera.store.close();
  });
});

const identityOf = (p: P) => (p.store.debugState() as { identityDrive: string }).identityDrive;

function savedRecord(admin: P, folderId: string) {
  const saved = JSON.parse(
    admin.deps.fs.readFileSync(join(admin.deps.storageDir, "justus.json"), "utf8"),
  );
  return saved.folders.find((f: { id: string }) => f.id === folderId);
}

/** The Admin's phone started again, after `change` to what it saved about the album. */
async function restartAdmin(
  admin: P,
  options: {
    folderId: string;
    change?: (folder: ReturnType<typeof savedRecord>) => void;
    prepare?: (deps: P["deps"]) => void;
  },
): Promise<P> {
  await admin.store.close();
  const path = join(admin.deps.storageDir, "justus.json");
  const saved = JSON.parse(admin.deps.fs.readFileSync(path, "utf8"));
  options.change?.(saved.folders.find((f: { id: string }) => f.id === options.folderId));
  admin.deps.fs.writeFileSync(path, JSON.stringify(saved));
  const deps = restarted(admin.deps);
  options.prepare?.(deps);
  const store = createPhotoStore(deps);
  await store.ready();
  return { ...admin, deps, store };
}

/**
 * Moves the album the way that is left: at its next start the Admin's phone gives an album it
 * was handed a new key and new drives, once. A Remove moves nothing.
 */
async function moveAlbum(
  admin: P,
  options: { folderId: string; prepare?: (deps: P["deps"]) => void },
): Promise<P> {
  const { folderId } = options;
  const before = savedRecord(admin, folderId).shareKey;
  const moved = await restartAdmin(admin, {
    ...options,
    change: (folder) =>
      Object.assign(folder, { adminChain: [before, before], selfNs: `folder/${folderId}` }),
  });
  await until(() => savedRecord(moved, folderId).shareKey !== before);
  expect(savedRecord(moved, folderId).shareKey).not.toBe(before);
  return moved;
}

/** Off the network with the app closed, so a move finds them away. */
async function goAway(hub: ReturnType<typeof createFakeHub>, people: P[]): Promise<void> {
  for (const person of people) {
    await person.store.close();
    setFakeNodeConnected({ hub, node: person.node, connected: false });
  }
}

describe("colour seats through a Remove", () => {
  it("everyone who stays keeps their seat, on every phone", async () => {
    const s = await album();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const want = { admin: 0, [s.keys.nils]: 1, [s.keys.vera]: 3 };
    expect(await seats(s.admin)).toEqual(want);
    for (const p of [s.nils, s.vera]) await expect.poll(() => seats(p)).toEqual(want);
    await s.close();
  }, 20_000);

  it.each(["member", "reader"] as const)(
    "a newcomer let in as %s takes the freed seat, not one of those who stay",
    async (role) => {
      const s = await album();
      expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
      const dee = phone(s.hub, "Dee");
      await dee.store.ready();
      const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
      const asked = await dee.store.ask({
        code: folder.invite!.code,
        owner: identityOf(s.admin),
      });
      expect(asked[0]).toBeNull();
      await until(async () => (await s.admin.store.requests()).requests.length === 1);
      const { requests } = await s.admin.store.requests();
      const deeKey = requests[0]!.requesterKey;
      expect((await s.admin.store.respond(s.folderId, deeKey, true, role))[0]).toBeNull();
      expect(await seats(s.admin)).toEqual({
        admin: 0,
        [s.keys.nils]: 1,
        [deeKey]: 2,
        [s.keys.vera]: 3,
      });
      await dee.store.close();
      await s.close();
    },
    20_000,
  );

  it("keeps the seats when the Admin's phone restarts after it", async () => {
    const s = await album();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const admin = await restartAdmin(s.admin, { folderId: s.folderId });
    expect(await seats(admin)).toEqual({ admin: 0, [s.keys.nils]: 1, [s.keys.vera]: 3 });
    for (const p of [admin, s.nils, s.ben, s.vera]) await p.store.close();
  }, 20_000);

  it("keeps a Viewer's seat", async () => {
    const s = await album();
    expect((await s.admin.store.makeViewer(s.folderId, s.keys.vera))[0]).toBeNull();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const { members } = await s.admin.store.status();
    expect(members.find((m: { key: string }) => m.key === s.keys.vera)).toMatchObject({
      viewer: true,
      color: 3,
    });
    await s.close();
  }, 20_000);

  it("keeps the seat of someone the Admin's phone does not know yet", async () => {
    const hub = createFakeHub();
    const admin = phone(hub, "Anna");
    const nils = phone(hub, "Nils");
    const ben = phone(hub, "Ben");
    for (const p of [admin, nils, ben]) await p.store.ready();
    const target = identityOf(nils);
    const verify = admin.deps.drives.verifyIdentity.bind(admin.deps.drives);
    admin.deps.drives.verifyIdentity = (proof: Parameters<typeof verify>[0]) =>
      proof.identityKey === target ? false : verify(proof);
    const { id: folderId, shareKey } = (await admin.store.createFolder("Trip"))[1]!.folder;
    const nilsKey = await joinThroughAsk(admin.store, folderId, nils.store, shareKey);
    const benKey = await joinThroughAsk(admin.store, folderId, ben.store, shareKey);
    expect((await admin.store.removeMember(folderId, benKey))[0]).toBeNull();
    const dee = phone(hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(admin.store, folderId, dee.store, shareKey);
    expect(await seats(admin)).toEqual({ admin: 0, [nilsKey]: 1, [deeKey]: 2 });
    for (const p of [admin, nils, ben, dee]) await p.store.close();
  }, 20_000);
});

describe("colour seats while an album moves", () => {
  it("keeps the seat of everyone still to follow away from a newcomer, across a restart", async () => {
    const s = await album();
    const nilsId = identityOf(s.nils);
    await goAway(s.hub, [s.nils, s.ben, s.vera]);
    const moved = await moveAlbum(s.admin, { folderId: s.folderId });
    expect(savedRecord(moved, s.folderId).moving[nilsId].color).toBe(1);
    const admin = await restartAdmin(moved, { folderId: s.folderId });
    const dee = phone(s.hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(
      admin.store,
      s.folderId,
      dee.store,
      await shareKeyNow(admin.store, s.folderId),
    );
    expect(await seats(admin)).toEqual({
      admin: 0,
      [s.keys.nils]: 1,
      [s.keys.ben]: 2,
      [s.keys.vera]: 3,
      [deeKey]: 4,
    });
    await dee.store.close();
    await admin.store.close();
  }, 20_000);

  it("a Collaborator and a Viewer who followed have the seat they had", async () => {
    const s = await album();
    expect((await s.admin.store.makeViewer(s.folderId, s.keys.vera))[0]).toBeNull();
    const admin = await moveAlbum(s.admin, { folderId: s.folderId });
    await until(() => savedRecord(admin, s.folderId).moving === undefined, 10_000);
    expect(savedRecord(admin, s.folderId).moving).toBeUndefined();
    const { members } = await admin.store.status();
    const byName = Object.fromEntries(
      members.map((m: { name: string; viewer?: boolean; color?: number }) => [
        m.name,
        [m.color, m.viewer === true],
      ]),
    );
    expect(byName).toEqual({
      Anna: [0, false],
      Nils: [1, false],
      Ben: [2, false],
      Vera: [3, true],
    });
    for (const p of [admin, s.nils, s.ben, s.vera]) await p.store.close();
  }, 20_000);

  it("parses a bad saved seat as absent", async () => {
    const s = await album();
    const nilsId = identityOf(s.nils);
    await goAway(s.hub, [s.nils, s.ben, s.vera]);
    const moved = await moveAlbum(s.admin, { folderId: s.folderId });
    const admin = await restartAdmin(moved, {
      folderId: s.folderId,
      change: (folder) => {
        folder.moving[nilsId].color = 1.5;
      },
    });
    const now = await seats(admin);
    expect(now).toHaveProperty(s.keys.nils);
    expect(now[s.keys.nils]).toBeUndefined();
    await admin.store.close();
  }, 20_000);
});

describe("colour seats of someone not known at the move", () => {
  it("keeps their seat in the waiting list and when the Admin's phone learns who they are", async () => {
    const hub = createFakeHub();
    const admin = phone(hub, "Anna");
    const nils = phone(hub, "Nils");
    const ben = phone(hub, "Ben");
    for (const p of [admin, nils, ben]) await p.store.ready();
    const target = identityOf(nils);
    let blocked = true;
    const block = (deps: typeof admin.deps) => {
      const real = deps.drives.verifyIdentity.bind(deps.drives);
      deps.drives.verifyIdentity = (proof: Parameters<typeof real>[0]) =>
        blocked && proof.identityKey === target ? false : real(proof);
    };
    block(admin.deps);
    const created = await admin.store.createFolder("Trip");
    const folderId = created[1]!.folder.id;
    const shareKey = created[1]!.folder.shareKey;
    const nilsKey = await joinThroughAsk(admin.store, folderId, nils.store, shareKey);
    await joinThroughAsk(admin.store, folderId, ben.store, shareKey);
    await until(async () => (await admin.store.status()).members.length === 3);
    // Away: Nils's phone is closed and off the network, so it cannot follow before the checks.
    await goAway(hub, [nils]);
    const moved = await moveAlbum(admin, { folderId, prepare: block });
    const record = () => savedRecord(admin, folderId);
    expect(record().movingUnknown[nilsKey].color).toBe(1);
    expect(
      ((await moved.store.status()).members as { key: string; color?: number }[]).find(
        (m) => m.key === nilsKey,
      )?.color,
    ).toBe(1);
    // The waiting entry's seat survives a restart of the Admin's phone.
    const { store: admin2 } = await restartAdmin(moved, { folderId, prepare: block });
    expect(
      ((await admin2.status()).members as { key: string; color?: number }[]).find(
        (m) => m.key === nilsKey,
      )?.color,
    ).toBe(1);
    // A newcomer is kept away from the waiting person's seat.
    const dee = phone(hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(
      admin2,
      folderId,
      dee.store,
      await shareKeyNow(admin2, folderId),
    );
    expect(
      ((await admin2.status()).members as { key: string; color?: number }[]).find(
        (m) => m.key === deeKey,
      )?.color,
    ).toBe(3);
    await dee.store.close();
    blocked = false;
    await until(() => record().moving?.[target] !== undefined, 6_000);
    expect(record().moving[target].color).toBe(1);
    setFakeNodeConnected({ hub, node: nils.node, connected: true });
    await ben.store.close();
    await admin2.close();
  }, 20_000);
});
