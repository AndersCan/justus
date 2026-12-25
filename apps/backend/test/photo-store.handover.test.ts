/**
 * An album an earlier version handed to a Collaborator, before it gets its new key: the
 * Collaborator's phone is the Admin, and every other phone follows it there. Phones on the checked
 * fakes share one hub.
 */
import { describe, it, expect, vi } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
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
import { handOver, type HandoverPhone } from "./fakes/handed-over-album.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(check: () => boolean | Promise<boolean>, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}

/** How long a trace may take before the failure is reported without it. */
const TRACE_MS = 1_000;

interface UntilTracedOptions {
  ms: number;
  /** Printed before the failure, so a flake shows each phone's state, not just "expected false". */
  trace: () => unknown | Promise<unknown>;
}

async function untilTraced(check: () => boolean | Promise<boolean>, options: UntilTracedOptions) {
  const deadline = Date.now() + options.ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  const ok = await check();
  if (!ok) {
    const trace = await Promise.race([
      Promise.resolve().then(() => options.trace()),
      sleep(TRACE_MS).then(() => {
        throw new Error("it never settled");
      }),
    ])
      .then((traced) => JSON.stringify(traced, undefined, 2))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        return `trace failed: ${reason}`;
      });
    console.error("untilTraced timed out, trace:", trace);
  }
  expect(ok).toBe(true);
}

type Debug = {
  identityDrive: string;
  folders: Array<{
    role: string;
    shareKey: string;
    folderDrive: { key: string };
    adminChain?: string[];
    inviteOwner?: string;
    handover?: { to: string; written: boolean };
    takingOver?: string;
    handedBy?: string;
  }>;
};

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName,
    server: new FakeLoopbackServer(),
  });
  const phone: HandoverPhone & { node: typeof node } = {
    deps,
    node,
    store: createPhotoStore(deps),
  };
  return phone;
}
type Phone = ReturnType<typeof phone>;

const debugOf = (p: { store: { debugState(): unknown } }) => p.store.debugState() as Debug;
const identityOf = (p: Phone) => debugOf(p).identityDrive;
const trip = async (p: Phone) => (await p.store.folders()).folders.find((f) => f.name === "Trip")!;

/** Ada's "Trip" with Ben and Cy as Collaborators. */
async function scene() {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  const cy = phone(hub, "Cy");
  for (const p of [ada, ben, cy]) await p.store.ready();
  const created = await ada.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  const benKey = await joinThroughAsk(ada.store, folderId, ben.store, shareKey);
  const cyKey = await joinThroughAsk(ada.store, folderId, cy.store, shareKey);
  await until(async () => {
    const m = (await ada.store.status()).members;
    return m.length === 3 && m.every((x: { identity?: string }) => x.identity !== undefined);
  });
  const read = async (p: Phone, key: string, path: string) => {
    // Without the album's id, a drive its record does not name yet would open with no key.
    const { folders } = await p.store.folders();
    const folderId = folders.find((f) => f.name === "Trip")?.id;
    const albumKey = albumKeyFor(p.deps, { driveKey: key, folderId });
    const [openErr, drive] = await p.deps.drives.open(key, { timeoutMs: 5_000, albumKey });
    if (openErr) throw openErr;
    return (await drive.readSmall(path, 1 << 20, { timeoutMs: 2_000 })) ?? null;
  };
  const close = async () => {
    for (const p of [ada, ben, cy]) await p.store.close();
  };
  return { hub, ada, ben, cy, folderId, shareKey, benKey, cyKey, read, close };
}

describe("an album handed to a Collaborator", () => {
  it("Cy's phone reads Ben's drive before its record names Ben", async () => {
    const s = await scene();
    expect(debugOf(s.cy).folders[0]!.adminChain).toBeUndefined();
    const device = JSON.parse((await s.read(s.cy, s.benKey, "/device.json"))!);
    expect(device).toMatchObject({ name: "Ben" });
    await s.close();
  });

  it("makes their phone the Admin", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");

    const folder = await trip(s.ben);
    expect(folder.notice).toEqual({ kind: "madeAdmin", fromName: "Ada" });
    expect(debugOf(s.ben).folders[0]!.adminChain).toEqual([s.shareKey, s.benKey]);

    const lists = JSON.parse((await s.read(s.ben, s.benKey, "/members.json"))!);
    expect(Object.values(lists.members).map((m) => (m as { key: string }).key)).toEqual([s.cyKey]);
    await s.close();
  });

  it("names Ada on the Admin's row for Ben and for Cy, and on no row before", async () => {
    const s = await scene();
    expect(
      (await s.ben.store.status()).members.some(
        (m: { handedBy?: string }) => m.handedBy !== undefined,
      ),
    ).toBe(false);
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    const own = (await s.ben.store.status()).members[0]!;
    expect(own).toMatchObject({ admin: true, handedBy: "Ada" });
    await until(async () =>
      (await s.cy.store.status()).members.some(
        (m: { admin: boolean; handedBy?: string }) => m.admin && m.handedBy === "Ada",
      ),
    );
    for (const p of [s.ben, s.cy]) {
      const named = (await p.store.status()).members.filter(
        (m: { handedBy?: string }) => m.handedBy !== undefined,
      );
      expect(named.map((m: { admin: boolean }) => m.admin)).toEqual([true]);
    }
    await s.close();
  });

  it("the new Admin's album list no longer counts Ada once she has left", async () => {
    const hub = createFakeHub();
    const ada = phone(hub, "Ada");
    const ben = phone(hub, "Ben");
    for (const p of [ada, ben]) await p.store.ready();
    const { id, shareKey } = (await ada.store.createFolder("Trip"))[1]!.folder;
    await joinThroughAsk(ada.store, id, ben.store, shareKey);
    await until(async () => {
      const m = (await ada.store.status()).members;
      return m.length === 2 && m.every((x: { identity?: string }) => x.identity !== undefined);
    });
    await handOver({ from: ada, to: ben, folderId: id });
    await until(async () => (await trip(ben)).role === "creator", 30_000);
    await until(async () => (await ada.store.folders()).folders.length === 0, 30_000);
    expect((await ben.store.status()).members, "Ben's people list").toHaveLength(1);
    expect((await trip(ben)).members, "Ben's album list").toBe(1);
    await ada.store.close();
    await ben.store.close();
  }, 60_000);

  it("keeps Ben the Admin after his phone restarts", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    await s.ben.store.close();

    const reopened = createPhotoStore(restarted(s.ben.deps));
    await reopened.ready();
    const debug = debugOf({ store: reopened });
    expect(debug.folders[0]!.role).toBe("creator");
    expect(debug.folders[0]!.folderDrive.key).toBe(s.benKey);
    expect(debug.folders[0]!.adminChain).toEqual([s.shareKey, s.benKey]);
    expect((await reopened.folders()).folders[0]!.role).toBe("creator");
    await reopened.close();
    await s.ada.store.close();
    await s.cy.store.close();
  });

  it("names who made each live link, also after a second handover", async () => {
    const s = await scene();
    const day = 24 * 60 * 60 * 1000;
    const now = Math.floor(Date.now() / 1000) * 1000;
    const adaDay = now + day;
    const adaWeek = now + 7 * day - 60_000;
    const benHour = now + 60 * 60 * 1000;
    const makers = async (p: Pick<Phone, "store">) =>
      new Map(
        (await p.store.folders()).folders
          .find((f) => f.name === "Trip")!
          .invite!.links!.map((l: { endsAt: number; madeBy?: string }) => [
            l.endsAt,
            l.madeBy ?? "no madeBy",
          ]),
      );

    expect((await s.ada.store.saveInviteLink(s.folderId, adaDay))[0]).toBeNull();
    expect((await s.ada.store.saveInviteLink(s.folderId, adaWeek))[0]).toBeNull();
    expect(
      (await trip(s.ada)).invite!.links!.some(
        (l: { endsAt: number; madeBy?: string }) => "madeBy" in l,
      ),
    ).toBe(false);

    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    expect(await makers(s.ben)).toEqual(
      new Map([
        [adaDay, "Ada"],
        [adaWeek, "Ada"],
      ]),
    );

    const benFolderId = (await trip(s.ben)).id;
    expect((await s.ben.store.saveInviteLink(benFolderId, benHour))[0]).toBeNull();
    const withBens = new Map([
      [adaDay, "Ada"],
      [adaWeek, "Ada"],
      [benHour, "no madeBy"],
    ]);
    expect(await makers(s.ben)).toEqual(withBens);

    const dee = phone(s.hub, "Dee");
    await dee.store.ready();
    const { code, owner } = (await trip(s.ben)).invite!;
    expect((await dee.store.ask({ code, owner, linkEnd: adaDay }))[0]).toBeNull();
    await until(async () => (await s.ben.store.requests()).requests.length === 1);
    expect((await s.ben.store.requests()).requests[0]!.link).toMatchObject({
      endsAt: adaDay,
      madeBy: "Ada",
    });
    await dee.store.close();

    // Cy's phone can take the album only once it has followed it to Ben's drive.
    function listsOf(onPhone: Phone) {
      return debugOf(onPhone).folders[0]?.folderDrive.key;
    }
    await until(() => listsOf(s.cy) === listsOf(s.ben));
    await s.ben.store.close();
    await handOver({ from: s.ben, to: s.cy, folderId: benFolderId });
    await until(async () => (await trip(s.cy)).role === "creator");
    expect(await makers(s.cy)).toEqual(
      new Map([
        [adaDay, "Ada"],
        [adaWeek, "Ada"],
        [benHour, "Ben"],
      ]),
    );
    await s.close();
  }, 60_000);

  it("lets the new Admin change the lists on their own drive", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    const benFolderId = (await trip(s.ben)).id;

    expect((await s.ben.store.makeViewer(benFolderId, s.cyKey))[0]).toBeNull();
    const viewers = JSON.parse((await s.read(s.ben, s.benKey, "/viewers.json"))!);
    expect(Object.keys(viewers.viewers)).toEqual([s.cyKey]);
    expect(await s.read(s.ada, s.shareKey, "/viewers.json")).toBeNull();
    await s.close();
  });
});

describe("Ada's phone after Ben's phone has the album", () => {
  it("removes the album from her phone once Ben's phone says it has it", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await s.ada.store.folders()).folders.length === 0);
    expect((await s.ada.store.folders()).archived).toEqual([]);
    expect(debugOf(s.ada).folders).toEqual([]);
    expect((await trip(s.ben)).role).toBe("creator");
    await s.close();
  });
});

describe("other phones follow the new Admin", () => {
  const people = async (p: Phone) =>
    (await p.store.status()).members.map((m: { name: string }) => m.name).toSorted();

  it("a connected Collaborator reads Ben's lists, with Ada gone from them", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(() => debugOf(s.cy).folders[0]!.adminChain?.at(-1) === s.benKey);
    expect(debugOf(s.cy).folders[0]!.folderDrive.key).toBe(s.benKey);
    expect(debugOf(s.cy).folders[0]!.adminChain).toEqual([s.shareKey, s.benKey]);
    await until(async () => (await people(s.cy)).join() === "Ben,Cy");
    expect((await trip(s.cy)).role).toBe("member");
    expect((await trip(s.cy)).adminChanged).toEqual({ fromName: "Ada", toName: "Ben" });
    expect((await trip(s.ben)).adminChanged).toBeUndefined();
    expect((await s.cy.store.dismissAdminChanged((await trip(s.cy)).id))[0]).toBeNull();
    expect((await trip(s.cy)).adminChanged).toBeUndefined();
    await until(async () => (await s.ada.store.folders()).folders.length === 0);
    await s.close();
  });

  it("trusts Ben as the owner of the invite a phone joined through", async () => {
    const s = await scene();
    await s.cy.store.close();
    const file = join(s.cy.deps.storageDir, "justus.json");
    const saved = JSON.parse(s.cy.deps.fs.readFileSync(file, "utf8"));
    saved.folders[0].invite = { code: "ab".repeat(32), owner: identityOf(s.ada) };
    s.cy.deps.fs.writeFileSync(file, JSON.stringify(saved));
    const cy = createPhotoStore(restarted(s.cy.deps));
    await cy.ready();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(() => debugOf({ store: cy }).folders[0]!.adminChain?.at(-1) === s.benKey);
    expect(debugOf({ store: cy }).folders[0]!.inviteOwner).toBe(identityOf(s.ben));
    await cy.close();
    await s.ada.store.close();
    await s.ben.store.close();
  });

  it("a phone that was off follows once it reaches Ben alone", async () => {
    const s = await scene();
    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: false });
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    await sleep(200);
    expect(debugOf(s.cy).folders[0]!.adminChain).toBeUndefined();

    await s.ada.store.close();
    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: true });
    await until(() => debugOf(s.cy).folders[0]!.adminChain?.at(-1) === s.benKey, 30_000);
    await until(async () => (await people(s.cy)).join() === "Ben,Cy");
    expect((await trip(s.cy)).adminChanged).toEqual({ fromName: "Ada", toName: "Ben" });
    await s.ben.store.close();
    await s.cy.store.close();
  }, 40_000);

  it("keeps following Ben after the phone restarts", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(() => debugOf(s.cy).folders[0]!.adminChain?.at(-1) === s.benKey);
    await s.cy.store.close();

    const reopened = createPhotoStore(restarted(s.cy.deps));
    await reopened.ready();
    const folder = debugOf({ store: reopened }).folders[0]!;
    expect(folder.folderDrive.key).toBe(s.benKey);
    expect(folder.adminChain).toEqual([s.shareKey, s.benKey]);
    expect(folder.role).toBe("member");
    expect((await reopened.folders()).folders[0]!.adminChanged).toBeUndefined();
    await reopened.close();
    await s.ada.store.close();
    await s.ben.store.close();
  });

  it("a newcomer with the old share key lands on Ben's lists", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    const benFolderId = (await trip(s.ben)).id;
    const dee = phone(s.hub, "Dee");
    await dee.store.ready();
    const deeKey = await joinThroughAsk(s.ben.store, benFolderId, dee.store, s.shareKey);
    expect(debugOf(dee).folders[0]!.adminChain).toEqual([s.shareKey, s.benKey]);
    expect((await trip(dee)).role).toBe("member");
    expect(
      (await trip(dee)).adminChanged,
      "Trip: a newcomer after the handover is not told",
    ).toBeUndefined();
    const lists = JSON.parse((await s.read(s.ben, s.benKey, "/members.json"))!);
    expect(Object.values(lists.members).map((m) => (m as { key: string }).key)).toContain(deeKey);
    await dee.store.close();
    await s.close();
  });

  it("a phone whose new Admin lists no earlier drive for the old one still names the new Admin", async () => {
    const s = await scene();
    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: false });
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    // Ben joined through an ask, so his drive lives under the ask's namespace, saved as selfNs.
    const benSaved = JSON.parse(
      s.ben.deps.fs.readFileSync(join(s.ben.deps.storageDir, "justus.json"), "utf8"),
    );
    const benNs = benSaved.folders.find((f: { name?: string }) => f.name === "Trip").selfNs;
    const benDrive = await s.ben.deps.drives.openOwn(benNs, {
      albumKey: albumKeyFor(s.ben.deps, { driveKey: s.benKey }),
    });
    expect(benDrive.key).toBe(s.benKey);
    await benDrive.put("/earlier.json", Buffer.from(JSON.stringify({ version: 1, earlier: [] })));

    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: true });
    await until(() => debugOf(s.cy).folders[0]!.adminChain?.at(-1) === s.benKey, 30_000);
    expect(
      (await trip(s.cy)).adminChanged,
      "Trip: the old Admin's name is unknown, the page falls back to 'The Admin'",
    ).toEqual({ fromName: "", toName: "Ben" });
    await s.close();
  }, 40_000);

  it("a phone that was off takes the Viewer seat Ben gave it while it was away", async () => {
    const s = await scene();
    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: false });
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    expect((await s.ben.store.makeViewer((await trip(s.ben)).id, s.cyKey))[0]).toBeNull();

    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: true });
    await until(() => debugOf(s.cy).folders[0]!.adminChain?.at(-1) === s.benKey, 30_000);
    await until(async () => (await trip(s.cy)).role === "reader");
    expect((await trip(s.cy)).adminChanged, "Trip: a phone that became a Viewer is told").toEqual({
      fromName: "Ada",
      toName: "Ben",
    });
    await s.close();
  }, 40_000);

  it("a phone that was off learns Ben deleted the album", async () => {
    const s = await scene();
    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: false });
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    expect((await s.ben.store.deleteAlbum((await trip(s.ben)).id))[0]).toBeNull();

    setFakeNodeConnected({ hub: s.hub, node: s.cy.node, connected: true });
    await until(async () => (await s.cy.store.folders()).folders.length === 0, 30_000);
    await s.close();
  }, 40_000);

  it("tells the screen when a connected phone follows Ben", async () => {
    const s = await scene();
    await s.cy.store.close();
    const pushes: string[] = [];
    const cy = createPhotoStore({
      ...restarted(s.cy.deps),
      onChanged: (e: { cause: string }) => pushes.push(e.cause),
    });
    await cy.ready();
    await sleep(500);
    pushes.length = 0;
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(() => debugOf({ store: cy }).folders[0]!.adminChain?.at(-1) === s.benKey);
    await until(() => pushes.includes("enroll"));
    await cy.close();
    await s.ada.store.close();
    await s.ben.store.close();
  });

  it("a phone that was restarted after a handover it missed follows Ben and lists Ada's and Ben's photos", async () => {
    const s = await scene();
    await s.ada.store.setActive(s.folderId);
    await s.ada.store.addBytes("ada.jpg", new Uint8Array([1, 2, 3, 41]));
    const benId = (await trip(s.ben)).id;
    await s.ben.store.setActive(benId);
    await s.ben.store.addBytes("ben.jpg", new Uint8Array([1, 2, 3, 42]));
    const cyId = (await trip(s.cy)).id;
    await s.cy.store.setActive(cyId);
    const names = async (st: Phone["store"]) =>
      (await st.list())
        .map((p: { name: string }) => p.name)
        .toSorted()
        .join();
    await until(async () => (await names(s.cy.store)) === "ada.jpg,ben.jpg");
    await s.cy.store.close();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    await s.ada.store.close();
    const cy = createPhotoStore(restarted(s.cy.deps));
    await cy.ready();
    await until(() => debugOf({ store: cy }).folders[0]!.adminChain?.at(-1) === s.benKey, 30_000);
    expect(
      (await cy.folders()).folders[0]!.adminChanged,
      "Trip: Cy's app started after the handover still tells it",
    ).toEqual({ fromName: "Ada", toName: "Ben" });
    await cy.setActive((await cy.folders()).folders[0]!.id);
    await until(async () => (await names(cy)) === "ada.jpg,ben.jpg");
    await cy.close();
    await s.ben.store.close();
  }, 60_000);

  type Scene = Awaited<ReturnType<typeof scene>>;
  interface CyReadingOptions {
    /** Runs in place of every small read; `real` does the read itself. */
    read: (
      file: { key: string; path: string },
      real: () => Promise<string | null | undefined>,
    ) => Promise<string | null | undefined>;
  }

  /** Cy's phone started again, its reads going through `options.read`. */
  async function cyReading(album: Scene, options: CyReadingOptions) {
    await album.cy.store.close();
    const deps = restarted(album.cy.deps);
    const open = deps.drives.open.bind(deps.drives);
    deps.drives.open = async (...args: unknown[]) => {
      const opened = await open(...args);
      const drive = opened[1];
      if (!drive) return opened;
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = (path: string, ...rest: unknown[]) =>
        options.read({ key: drive.key, path }, () => readSmall(path, ...rest));
      return opened;
    };
    const store = createPhotoStore(deps);
    await store.ready();
    return store;
  }
  const adminOnCy = (store: Phone["store"]) => debugOf({ store }).folders[0]!.adminChain?.at(-1);

  it("Cy's phone follows Ben once his lists arrive, when Ada's note came first and she is gone", async () => {
    const s = await scene();
    let arrived = false;
    let asked = false;
    const cy = await cyReading(s, {
      read: async ({ key, path }, real) => {
        if (key !== s.benKey || path !== "/members.json" || arrived) return real();
        asked = true;
        return undefined;
      },
    });
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    await until(() => asked);
    await s.ada.store.close();
    await sleep(1_000);
    expect(adminOnCy(cy)).not.toBe(s.benKey);

    arrived = true;
    const benId = (await trip(s.ben)).id;
    await s.ben.store.setActive(benId);
    await s.ben.store.addBytes("ben.jpg", new Uint8Array([1, 2, 3, 71]));
    await until(() => adminOnCy(cy) === s.benKey);
    await cy.close();
    await s.ben.store.close();
  }, 60_000);

  it("Cy's phone follows Ben when Ada's note arrives while it is still looking for one", async () => {
    const s = await scene();
    const { promise: looked, resolve: finishLook } = Promise.withResolvers<void>();
    let looks = 0;
    const cy = await cyReading(s, {
      read: async ({ path }, real) => {
        if (path !== "/admin.json") return real();
        looks += 1;
        if (looks > 1) return real();
        const found = await real();
        await looked;
        return found;
      },
    });
    await until(() => looks === 1);
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator");
    await s.ada.store.close();
    await sleep(1_000);
    finishLook();
    await until(() => adminOnCy(cy) === s.benKey);
    await cy.close();
    await s.ben.store.close();
  }, 60_000);

  it("Ada's photos stay under her name after she leaves, and Ben can delete one", async () => {
    const s = await scene();
    await s.ada.store.setActive(s.folderId);
    await s.ada.store.addBytes("ada1.jpg", new Uint8Array([1, 2, 3, 51]));
    await s.ada.store.addBytes("ada2.jpg", new Uint8Array([1, 2, 3, 52]));
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator", 30_000);
    await until(async () => (await s.ada.store.folders()).folders.length === 0, 30_000);
    await s.ada.store.close();
    const benId = (await trip(s.ben)).id;
    const cyId = (await trip(s.cy)).id;
    await s.ben.store.setActive(benId);
    await s.cy.store.setActive(cyId);
    const names = async (st: Phone["store"]) =>
      (await st.list())
        .map((p: { name: string }) => p.name)
        .toSorted()
        .join();
    await until(async () => (await names(s.ben.store)) === "ada1.jpg,ada2.jpg", 30_000);
    await until(async () => (await names(s.cy.store)) === "ada1.jpg,ada2.jpg", 30_000);
    const photos = await s.ben.store.list();
    expect(photos.every((p: { member?: { name: string } }) => p.member?.name === "Ada")).toBe(true);
    const ada1 = photos.find((p: { name: string }) => p.name === "ada1.jpg")!;
    expect((await s.ben.store.remove(ada1.id, benId))[0]).toBeNull();
    await untilTraced(async () => (await names(s.cy.store)) === "ada2.jpg", {
      ms: 30_000,
      trace: async () => ({
        cyNames: await names(s.cy.store),
        benNames: await names(s.ben.store),
        cy: debugOf(s.cy),
        ben: debugOf(s.ben),
      }),
    });
    expect(await names(s.ben.store)).toBe("ada2.jpg");
    await s.cy.store.close();
    await s.ben.store.close();
  }, 90_000);

  it("Ada's old photos stay after she leaves and Ben lets her back in", async () => {
    const s = await scene();
    await s.ada.store.setActive(s.folderId);
    await s.ada.store.addBytes("ada1.jpg", new Uint8Array([1, 2, 3, 61]));
    await s.ada.store.addBytes("ada2.jpg", new Uint8Array([1, 2, 3, 62]));
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator", 30_000);
    await until(async () => (await s.ada.store.folders()).folders.length === 0, 30_000);
    const benId = (await trip(s.ben)).id;
    const cyId = (await trip(s.cy)).id;
    await s.ben.store.setActive(benId);
    await s.cy.store.setActive(cyId);
    const names = async (st: Phone["store"]) =>
      (await st.list())
        .map((p: { name: string }) => p.name)
        .toSorted()
        .join();
    await until(async () => (await names(s.cy.store)) === "ada1.jpg,ada2.jpg", 30_000);
    // Ada is let back in: her new drive, under the same identity, is enrolled.
    const benCode = (await trip(s.ben)).invite!.code;
    await joinThroughAsk(s.ben.store, benId, s.ada.store, s.shareKey);
    // Her new drive comes to hold as many photos as her old one did.
    const again = await s.ada.deps.drives.openOwn(`ask/${benCode}`, {
      albumKey: albumKeyFor(s.ada.deps, { driveKey: s.shareKey }),
    });
    await again.put("/photos/x1.jpg", Buffer.from([9, 9, 1]));
    await again.put("/photos/x2.jpg", Buffer.from([9, 9, 2]));
    await sleep(5_000);
    expect(await names(s.cy.store)).toContain("ada1.jpg,ada2.jpg");
    expect(await names(s.ben.store)).toContain("ada1.jpg,ada2.jpg");
    await s.close();
  }, 120_000);

  it("a photo Ada adds again after Ben lets her back in is listed once", async () => {
    const s = await scene();
    await s.ada.store.setActive(s.folderId);
    await s.ada.store.addBytes("ada1.jpg", new Uint8Array([1, 2, 3, 61]));
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(async () => (await trip(s.ben)).role === "creator", 30_000);
    await until(async () => (await s.ada.store.folders()).folders.length === 0, 30_000);
    const benId = (await trip(s.ben)).id;
    const cyId = (await trip(s.cy)).id;
    await s.ben.store.setActive(benId);
    await s.cy.store.setActive(cyId);
    const names = async (st: Phone["store"]) =>
      (await st.list())
        .map((p: { name: string }) => p.name)
        .toSorted()
        .join();
    await until(async () => (await names(s.cy.store)) === "ada1.jpg", 30_000);
    const old = (await s.cy.store.list()).find((p: { name: string }) => p.name === "ada1.jpg");
    const benCode = (await trip(s.ben)).invite!.code;
    await joinThroughAsk(s.ben.store, benId, s.ada.store, s.shareKey);
    // Back in, Ada adds the same photo again (same bytes) on her new drive.
    const again = await s.ada.deps.drives.openOwn(`ask/${benCode}`, {
      albumKey: albumKeyFor(s.ada.deps, { driveKey: s.shareKey }),
    });
    await again.put("/photos/x1.jpg", Buffer.from([1, 2, 3, 61]), {
      metadata: { name: "ada1.jpg", sha256: old?.sha256, addedAt: Date.now(), mime: "image/jpeg" },
    });
    await until(async () => (await names(s.cy.store)) === "ada1.jpg", 30_000);
    await sleep(3_000);
    expect(await names(s.cy.store)).toBe("ada1.jpg");
    expect(await names(s.ben.store)).toBe("ada1.jpg");
    await s.close();
  }, 120_000);

  it("a connected phone hears Ben's later changes on Ben's drive", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
    await until(() => debugOf(s.cy).folders[0]!.adminChain?.at(-1) === s.benKey);
    await until(async () => (await trip(s.ben)).role === "creator");
    expect((await s.ben.store.makeViewer((await trip(s.ben)).id, s.cyKey))[0]).toBeNull();
    await until(async () => (await trip(s.cy)).role === "reader");
    await s.close();
  }, 40_000);

  for (const what of ["removed", "deleted"] as const) {
    it(`a phone restarted after Ben ${what} it while it was off, Ada gone`, async () => {
      const s = await scene();
      await s.cy.store.close();
      await handOver({ from: s.ada, to: s.ben, folderId: s.folderId });
      await until(async () => (await trip(s.ben)).role === "creator");
      const benId = (await trip(s.ben)).id;
      s.ben.makesKeys = true;
      if (what === "removed")
        expect((await s.ben.store.removeMember(benId, s.cyKey))[0]).toBeNull();
      else expect((await s.ben.store.deleteAlbum(benId))[0]).toBeNull();
      await sleep(500);
      await s.ada.store.close();
      const cy = createPhotoStore(restarted(s.cy.deps));
      await cy.ready();
      if (what === "removed")
        await until(
          () => debugOf({ store: cy }).folders[0]?.adminChain?.at(-1) === s.benKey,
          30_000,
        );
      if (what === "removed")
        await until(
          async () => (await cy.folders()).folders[0]?.notice?.kind === "removed",
          15_000,
        );
      else await until(async () => (await cy.folders()).folders.length === 0, 15_000);
      await cy.close();
      await s.ben.store.close();
    }, 90_000);
  }
});

describe("untilTraced", () => {
  it.each([
    [
      "a trace that throws",
      () => {
        throw new Error("boom");
      },
    ],
    [
      "a circular trace",
      () => {
        const self: Record<string, unknown> = {};
        self.self = self;
        return self;
      },
    ],
    ["a trace with a BigInt", () => ({ n: 1n })],
    ["a trace that never settles", () => new Promise(() => {})],
  ])("keeps the timeout assertion for %s", async (_name, trace) => {
    const silence = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(untilTraced(() => false, { ms: 0, trace })).rejects.toThrow("expected false");
    } finally {
      silence.mockRestore();
    }
  });
});
