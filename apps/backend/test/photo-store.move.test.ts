/**
 * Remove takes a person off the album's lists and moves nothing. An album from
 * before keys still moves to its first key, and everyone in it follows. Phones
 * on the checked fakes share one hub.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { ErrorCode } from "@ekrooh/bare/core";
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
import { smallPhoto } from "./small-photo.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function until(done: () => boolean | Promise<boolean>, ms = 3_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 20) await sleep(20);
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const server = new FakeLoopbackServer();
  const deps = fakeStoreDeps({ hub, node, deviceName, server });
  return { deps, node, server, store: createPhotoStore(deps) };
}

const identityOf = (s: { store: { debugState(): unknown } }) =>
  (s.store.debugState() as { identityDrive: string }).identityDrive;

/** Anna's album with Nils and Ben as Collaborators and Vera as a Viewer. */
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
  expect((await admin.store.makeViewer(folderId, keys.vera))[0]).toBeNull();
  await until(async () => {
    const m = (await admin.store.status()).members;
    return m.length === 4 && m.every((x: { identity?: string }) => x.identity !== undefined);
  });
  function saved() {
    return JSON.parse(
      admin.deps.fs.readFileSync(join(admin.deps.storageDir, "justus.json"), "utf8"),
    );
  }
  function record() {
    return saved().folders.find((f: { id: string }) => f.id === folderId);
  }
  const close = async () => {
    for (const p of [admin, nils, ben, vera]) await p.store.close();
  };
  return { hub, admin, nils, ben, vera, folderId, shareKey, keys, saved, record, close };
}

describe("Remove takes a person off the lists and moves nothing", () => {
  it.each(["ben", "vera"] as const)(
    "removing %s keeps the album's key, its drives and its invite link",
    async (who) => {
      const s = await album();
      const before = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
      const [error] = await s.admin.store.removeMember(s.folderId, s.keys[who]);
      expect(error).toBeNull();
      const after = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
      expect(after.shareKey).toBe(before.shareKey);
      expect(after.driveKey).toBe(before.driveKey);
      expect(after.invite!.code).toBe(before.invite!.code);
      const record = s.record();
      expect(record.shareKey).toBe(before.shareKey);
      expect(record.pastKeys).toBeUndefined();
      expect(record.moves).toBeUndefined();
      expect(record.moveOwed).toBeUndefined();
      const members = (await s.admin.store.status()).members;
      expect(members.some((m: { key: string }) => m.key === s.keys[who])).toBe(false);
      await s.close();
    },
  );

  it("keeps everyone who stays on the list, with their role", async () => {
    const s = await album();
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    const status = (await s.admin.store.status()).members as { key: string; viewer?: boolean }[];
    expect(status).toHaveLength(3);
    const nils = status.find((m) => m.key === s.keys.nils);
    expect(nils).toBeDefined();
    expect(nils!.viewer).toBeUndefined();
    expect(status.find((m) => m.key === s.keys.vera)?.viewer).toBe(true);
    expect(status.some((m) => m.key === s.keys.ben)).toBe(false);
    await s.close();
  });

  it("never owes the removed person an answer", async () => {
    const s = await album();
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    const record = s.record();
    expect(identityOf(s.ben)).not.toBe(identityOf(s.admin));
    expect(record.answers?.[identityOf(s.ben)]).toBeUndefined();
    await s.close();
  });

  it("refuses to remove yourself or a stranger", async () => {
    const s = await album();
    const own = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    expect((await s.admin.store.removeMember(s.folderId, own.driveKey))[0]!.code).toBe(
      PhotoError.INVALID_KEY,
    );
    expect((await s.admin.store.removeMember(s.folderId, "e".repeat(64)))[0]!.code).toBe(
      PhotoError.NOT_FOUND,
    );
    expect(s.record().moves).toBeUndefined();
    await s.close();
  });

  it("a second Remove takes the second person off too, and keeps who stays", async () => {
    const s = await album();
    const first = s.record().shareKey;
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    const [error] = await s.admin.store.removeMember(s.folderId, s.keys.nils);
    expect(error).toBeNull();
    const keys = (await s.admin.store.status()).members.map((m: { key: string }) => m.key);
    expect(keys).toHaveLength(2);
    expect(keys).toContain(s.keys.vera);
    expect(s.record().shareKey).toBe(first);
    await s.close();
  });

  it("the album list counts who stays, and a photo added after the Remove reaches them", async () => {
    const s = await album();
    const count = async () =>
      (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!.members;
    expect(await count(), "before the Remove").toBe(4);
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    expect((await s.admin.store.status()).members, "people list after the Remove").toHaveLength(3);
    const listed = await count();
    await s.admin.store.addBytes("after.jpg", smallPhoto(7, 7, 1), s.folderId);
    await until(
      async () => (await s.nils.store.list({ all: true })).some((p) => p.name === "after.jpg"),
      6_000,
    );
    expect((await s.nils.store.list({ all: true })).map((p) => p.name)).toContain("after.jpg");
    expect(listed, "album list after the Remove").toBe(3);
    await s.close();
  }, 20_000);

  it("keeps the album's key and who is in it across a restart", async () => {
    const s = await album();
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    const expected = s.record();
    await s.admin.store.close();
    const again = createPhotoStore(restarted(s.admin.deps));
    await again.ready();
    const record = s.record();
    expect(record.shareKey).toBe(expected.shareKey);
    expect((await again.folders()).folders.find((f) => f.id === s.folderId)!.shareKey).toBe(
      expected.shareKey,
    );
    const keys = (await again.status()).members.map((m: { key: string }) => m.key);
    expect(keys).toHaveLength(3);
    expect(keys).toContain(s.keys.nils);
    expect(keys).not.toContain(s.keys.ben);
    await again.close();
    for (const p of [s.nils, s.ben, s.vera]) await p.store.close();
  });
});

type SavedAlbum = Record<string, unknown> & { shareKey: string };

function savedAlbums(deps: ReturnType<typeof phone>["deps"]): { folders: SavedAlbum[] } {
  return JSON.parse(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
}

/** Like `album()`, but the Admin's phone cannot yet tell who `who` is. */
async function albumWithUnknown(who: "nils" | "vera") {
  const hub = createFakeHub();
  const admin = phone(hub, "Anna");
  const nils = phone(hub, "Nils");
  const ben = phone(hub, "Ben");
  const vera = phone(hub, "Vera");
  for (const p of [admin, nils, ben, vera]) await p.store.ready();
  const target = identityOf(who === "nils" ? nils : vera);
  const real = admin.deps.drives.verifyIdentity.bind(admin.deps.drives);
  admin.deps.drives.verifyIdentity = (proof: Parameters<typeof real>[0]) =>
    proof.identityKey === target ? false : real(proof);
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
  expect((await admin.store.makeViewer(folderId, keys.vera))[0]).toBeNull();
  await until(async () => {
    const m = (await admin.store.status()).members as { identity?: string }[];
    return m.length === 4 && m.filter((x) => x.identity !== undefined).length >= 3;
  });
  const reconnect = async (p: typeof nils) => {
    setFakeNodeConnected({ hub, node: p.node, connected: false });
    await sleep(50);
    setFakeNodeConnected({ hub, node: p.node, connected: true });
  };
  const close = async () => {
    for (const p of [admin, nils, ben, vera]) await p.store.close();
  };
  return { hub, admin, nils, ben, vera, folderId, keys, reconnect, close };
}

describe("someone not known at the Remove", () => {
  type Scene = Awaited<ReturnType<typeof albumWithUnknown>>;
  const listed = async (s: Scene, key: string) =>
    ((await s.admin.store.status()).members as { key: string; viewer?: boolean }[]).find(
      (m) => m.key === key,
    );

  it("is still on the Admin's people list after the Remove", async () => {
    const s = await albumWithUnknown("nils");
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const row = await listed(s, s.keys.nils);
    expect(row).toBeDefined();
    expect(row!.viewer).toBeUndefined();
    await s.close();
  }, 20_000);

  it("is still in the album after a restart", async () => {
    const s = await albumWithUnknown("nils");
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    await s.admin.store.close();
    const again = createPhotoStore(restarted(s.admin.deps));
    await again.ready();
    expect(
      ((await again.status()).members as { key: string }[]).some((m) => m.key === s.keys.nils),
    ).toBe(true);
    await again.close();
    for (const p of [s.nils, s.ben, s.vera]) await p.store.close();
  }, 20_000);

  it("keeps a Viewer's device drive open while their identity is unknown", async () => {
    const s = await albumWithUnknown("vera");
    const drives = s.admin.deps.drives;
    const released: string[] = [];
    const realRelease = drives.release.bind(drives);
    drives.release = async (drive: Parameters<typeof realRelease>[0]) => {
      released.push(String((drive as { key: unknown }).key));
      return realRelease(drive);
    };
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    await s.reconnect(s.nils);
    await sleep(1_000);
    expect(released).not.toContain(s.keys.vera);
    await s.close();
  }, 30_000);

  it("removing them while unknown takes them off the list", async () => {
    const s = await albumWithUnknown("nils");
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    expect((await s.admin.store.removeMember(s.folderId, s.keys.nils))[0]).toBeNull();
    expect(await listed(s, s.keys.nils)).toBeUndefined();
    await s.close();
  }, 20_000);
});

describe("someone who asked through the invite and is removed", () => {
  it("is no longer owed an answer, so an old accept never reaches them", async () => {
    const s = await album();
    const carl = phone(s.hub, "Carl");
    await carl.store.ready();
    const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    expect(
      (
        await carl.store.ask({
          code: folder.invite!.code,
          owner: identityOf(s.admin),
        })
      )[0],
    ).toBeNull();
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await s.admin.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await s.admin.store.respond(s.folderId, requesterKey, true))[0]).toBeNull();
    expect(s.record().answers[identityOf(carl)]).toBe("accepted");

    expect((await s.admin.store.removeMember(s.folderId, requesterKey))[0]).toBeNull();
    const answers = s.record().answers as Record<string, string>;
    expect(answers[identityOf(carl)]).toBeUndefined();
    await carl.store.close();
    await s.close();
  });
});

describe("someone removed who asks again with the invite link", () => {
  it("is accepted: the kept album becomes the live one under the same id, another kept album stays", async () => {
    const s = await album();
    const carl = phone(s.hub, "Carl");
    await carl.store.ready();
    const first = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    const owner = identityOf(s.admin);
    expect(
      (
        await carl.store.ask({
          code: first.invite!.code,
          owner,
        })
      )[0],
    ).toBeNull();
    let requesterKey = "";
    await until(async () => {
      requesterKey = (await s.admin.store.requests()).requests[0]?.requesterKey ?? "";
      return requesterKey !== "";
    });
    expect((await s.admin.store.respond(s.folderId, requesterKey, true))[0]).toBeNull();

    // A second album of the same Admin that Carl also keeps, removed from it earlier.
    const other = await s.admin.store.createFolder("Other");
    const otherId = other[1]!.folder.id;
    const otherCode = other[1]!.folder.invite!.code;
    expect((await carl.store.ask({ code: otherCode, owner }))[0]).toBeNull();
    let otherKey = "";
    await until(async () => {
      otherKey =
        (await s.admin.store.requests()).requests.find((r) => r.requesterKey !== requesterKey)
          ?.requesterKey ?? "";
      return otherKey !== "";
    });
    expect((await s.admin.store.respond(otherId, otherKey, true))[0]).toBeNull();

    const carlFolders = async () => (await carl.store.folders()).folders;
    await until(async () => (await carlFolders()).length === 2, 10_000);
    const kept = (await carlFolders()).find((f) => f.name === "Trip")!;
    const otherKept = (await carlFolders()).find((f) => f.name === "Other")!;

    expect((await s.admin.store.removeMember(s.folderId, requesterKey))[0]).toBeNull();
    expect((await s.admin.store.removeMember(otherId, otherKey))[0]).toBeNull();
    await until(
      async () => (await carlFolders()).every((f) => f.notice?.kind === "removed"),
      15_000,
    );

    const now = (await s.admin.store.folders()).folders.find((f) => f.id === otherId)!;
    expect(now.invite!.code).toBe(otherCode);
    expect(
      (
        await carl.store.ask({
          code: now.invite!.code,
          owner,
        })
      )[0],
    ).toBeNull();
    await until(async () => (await s.admin.store.requests()).requests.length > 0, 10_000);
    const again = (await s.admin.store.requests()).requests[0]!.requesterKey;
    expect((await s.admin.store.respond(otherId, again, true))[0]).toBeNull();

    await until(
      async () => (await carlFolders()).find((f) => f.id === otherKept.id)?.notice === undefined,
      15_000,
    );
    const after = await carlFolders();
    expect(after.length).toBe(2);
    const live = after.find((f) => f.id === otherKept.id)!;
    expect(live.shareKey).toBe(now.shareKey);
    expect(live.notice).toBeUndefined();
    const stay = after.find((f) => f.id === kept.id)!;
    expect(stay.shareKey).toBe(kept.shareKey);
    expect(stay.notice?.kind).toBe("removed");
    await carl.store.close();
    await s.close();
  });
});

/** Carl joined Anna's Trip through its invite and was then removed: he keeps a copy with a removed notice. */
async function removedCarl() {
  const s = await album();
  const carl = phone(s.hub, "Carl");
  await carl.store.ready();
  const owner = identityOf(s.admin);
  const first = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
  const oldKey = first.shareKey;
  expect(
    (
      await carl.store.ask({
        code: first.invite!.code,
        owner,
      })
    )[0],
  ).toBeNull();
  let requesterKey = "";
  await until(async () => {
    requesterKey = (await s.admin.store.requests()).requests[0]?.requesterKey ?? "";
    return requesterKey !== "";
  });
  expect((await s.admin.store.respond(s.folderId, requesterKey, true))[0]).toBeNull();
  const carlFolders = async () => (await carl.store.folders()).folders;
  await until(async () => (await carlFolders()).length === 1, 10_000);
  const kept = (await carlFolders())[0]!;
  expect((await s.admin.store.removeMember(s.folderId, requesterKey))[0]).toBeNull();
  await until(async () => (await carlFolders())[0]?.notice?.kind === "removed", 15_000);
  const now = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
  return { s, carl, owner, oldKey, kept, now, carlFolders };
}

describe("a request from someone removed", () => {
  it("carries the removal until they are let back in, across a decline and a restart", async () => {
    const before = Date.now();
    const { s, carl, owner, now } = await removedCarl();
    const id = identityOf(carl);
    const removals = () => s.record().removals as Record<string, { name: string; at: number }>;
    expect(removals()[id]).toEqual({ name: "Carl", at: expect.any(Number) });
    expect(removals()[id]!.at).toBeGreaterThanOrEqual(before);
    expect(removals()[id]!.at).toBeLessThanOrEqual(Date.now());
    const entry = removals()[id]!;

    expect((await carl.store.ask({ code: now.invite!.code, owner }))[0]).toBeNull();
    await until(async () => (await s.admin.store.requests()).requests.length === 1, 10_000);
    const first = (await s.admin.store.requests()).requests[0]!;
    expect(first.removedEarlier).toEqual(entry);
    expect(first.declinedEarlier).toBeUndefined();

    expect((await s.admin.store.respond(s.folderId, first.requesterKey, false))[0]).toBeNull();
    await until(async () => (await s.admin.store.requests()).requests.length === 0, 10_000);
    await new Promise((r) => setTimeout(r, 20));
    expect((await carl.store.ask({ code: now.invite!.code, owner }))[0]).toBeNull();
    await until(async () => (await s.admin.store.requests()).requests.length === 1, 10_000);
    const second = (await s.admin.store.requests()).requests[0]!;
    expect(second.removedEarlier).toEqual(entry);
    expect(second.declinedEarlier).toBe(true);
    expect(removals()[id]).toEqual(entry);

    const again = createPhotoStore(restarted(s.admin.deps));
    await again.ready();
    await until(async () => (await again.requests()).requests.length === 1, 10_000);
    expect((await again.requests()).requests[0]!.removedEarlier).toEqual(entry);
    await again.close();
    await carl.store.close();
    await s.close();
  }, 60_000);

  it("notes a removed Viewer too, under the name the album lists", async () => {
    const s = await album();
    const listed = ((await s.admin.store.status()).members as { key: string; name: string }[]).find(
      (m) => m.key === s.keys.vera,
    )!.name;
    expect((await s.admin.store.removeMember(s.folderId, s.keys.vera))[0]).toBeNull();
    expect(s.record().removals?.[identityOf(s.vera)]).toEqual({
      name: listed,
      at: expect.any(Number),
    });
    await s.close();
  });

  it("is forgotten once they are accepted", async () => {
    const { s, carl, owner, now } = await removedCarl();
    expect((await carl.store.ask({ code: now.invite!.code, owner }))[0]).toBeNull();
    await until(async () => (await s.admin.store.requests()).requests.length === 1, 10_000);
    const key = (await s.admin.store.requests()).requests[0]!.requesterKey;
    expect((await s.admin.store.respond(s.folderId, key, true))[0]).toBeNull();
    expect(s.record().removals?.[identityOf(carl)]).toBeUndefined();
    await carl.store.close();
    await s.close();
  }, 40_000);
});

describe("an answer that names a kept album", () => {
  it("from another Admin never replaces a kept album", async () => {
    const { s, carl, oldKey, kept, carlFolders } = await removedCarl();
    const mal = phone(s.hub, "Mal");
    await mal.store.ready();
    const made = await mal.store.createFolder("Mal's");
    const malId = made[1]!.folder.id;
    const movedFrom = [carl.deps.drives.discoveryKeyOf(oldKey)];
    const network = mal.deps.network;
    const sendAnswer = network.sendAnswer.bind(network);
    network.sendAnswer = ((conn: number, msg: { answer?: string }) =>
      sendAnswer(
        conn,
        (msg.answer === "accepted" ? { ...msg, movedFrom } : msg) as never,
      )) as typeof network.sendAnswer;
    expect(
      (
        await carl.store.ask({
          code: made[1]!.folder.invite!.code,
          owner: identityOf(mal),
        })
      )[0],
    ).toBeNull();
    await until(async () => (await mal.store.requests()).requests.length > 0, 10_000);
    const who = (await mal.store.requests()).requests[0]!.requesterKey;
    expect((await mal.store.respond(malId, who, true))[0]).toBeNull();
    await until(async () => (await carlFolders()).length === 2, 15_000);
    const after = await carlFolders();
    expect(after).toHaveLength(2);
    const trip = after.find((f) => f.id === kept.id)!;
    expect(trip.shareKey).toBe(kept.shareKey);
    expect(trip.notice?.kind).toBe("removed");
    expect(after.some((f) => f.name === "Mal's")).toBe(true);
    await mal.store.close();
    await carl.store.close();
    await s.close();
  }, 40_000);

  it("still replaces the kept album when the phone restarts before the join finishes", async () => {
    const { s, carl, owner, kept, now } = await removedCarl();
    const code = now.invite?.code ?? "";
    expect((await carl.store.ask({ code, owner }))[0]).toBeNull();
    await until(async () => (await s.admin.store.requests()).requests.length > 0, 10_000);
    // The answer reaches Carl's phone, the lists that name him again do not.
    setFakeNodeConnected({ hub: s.hub, node: carl.deps.node, connected: false });
    const again = (await s.admin.store.requests()).requests[0]!.requesterKey;
    expect((await s.admin.store.respond(s.folderId, again, true))[0]).toBeNull();
    function savedAsks(): { status: string }[] {
      const saved: { asks: { status: string }[] } = JSON.parse(
        carl.deps.fs.readFileSync(join(carl.deps.storageDir, "justus.json"), "utf8"),
      );
      return saved.asks;
    }
    await until(() => savedAsks().some((a) => a.status === "accepted"), 15_000);
    await carl.store.close();
    setFakeNodeConnected({ hub: s.hub, node: carl.deps.node, connected: true });
    const reopened = createPhotoStore(restarted(carl.deps));
    await reopened.ready();
    await until(async () => (await reopened.folders()).folders[0]?.notice === undefined, 15_000);
    const folders = (await reopened.folders()).folders;
    expect(folders.map((f) => [f.id, f.shareKey, f.role])).toEqual([
      [kept.id, now.shareKey, "member"],
    ]);
    expect(savedAsks()).toEqual([]);
    // He is in again for real: what he adds reaches the Admin.
    await reopened.setActive(kept.id);
    expect((await reopened.addBytes("back.jpg", smallPhoto(9, 8, 7)))[0]).toBeNull();
    await s.admin.store.setActive(s.folderId);
    await until(
      async () => (await s.admin.store.list()).some((photo) => photo.name === "back.jpg"),
      15_000,
    );
    await reopened.close();
    await s.close();
  }, 60_000);
});

describe("someone who asked through the invite link before a Remove", () => {
  async function waiting(opts: { declineFirst?: boolean; remove?: boolean } = {}) {
    const s = await album();
    const kim = phone(s.hub, "Kim");
    await kim.store.ready();
    const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    const ask = async () =>
      (
        await kim.store.ask({
          code: folder.invite!.code,
          owner: identityOf(s.admin),
        })
      )[0];
    expect(await ask()).toBeNull();
    let key = "";
    const listed = async () => {
      key = (await s.admin.store.requests()).requests[0]?.requesterKey ?? "";
      return key !== "";
    };
    await until(listed);
    expect(key).not.toBe("");
    if (opts.declineFirst) {
      expect((await s.admin.store.respond(s.folderId, key, false))[0]).toBeNull();
      await until(
        () =>
          (kim.store.debugState() as { asks: { status: string }[] }).asks[0]?.status === "declined",
      );
      expect(await ask()).toBeNull();
      await until(async () => (await s.admin.store.requests()).requests.length === 1);
    }
    if (opts.remove !== false)
      expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    return { ...s, kim, key, folder };
  }

  /** Kim's ask is still listed, and Accept lets her into the same album. */
  async function acceptLetsIn(
    s: { folderId: string; folder: { shareKey: string } },
    { admin, kim }: Record<"admin" | "kim", ReturnType<typeof createPhotoStore>>,
  ) {
    await until(async () => (await admin.requests()).requests.length > 0, 10_000);
    const { requests } = await admin.requests();
    expect(requests).toHaveLength(1);
    expect((await kim.folders()).asks?.[0]?.status).not.toBe("linkOff");
    const { requesterKey } = requests[0]!;
    expect((await admin.respond(s.folderId, requesterKey, true, "reader"))[0]).toBeNull();
    await until(async () => (await kim.folders()).folders.length > 0, 10_000);
    const joined = (await kim.folders()).folders.map(({ shareKey, role }) => ({ shareKey, role }));
    expect(joined).toEqual([{ shareKey: s.folder.shareKey, role: "reader" }]);
  }

  it.each([
    ["an ask", false],
    ["an ask again after a Decline", true],
  ])(
    "%s stays listed, and Accept lets them in",
    async (_, declineFirst) => {
      const s = await waiting({ declineFirst });
      await acceptLetsIn(s, { admin: s.admin.store, kim: s.kim.store });
      await s.kim.store.close();
      await s.close();
    },
    30_000,
  );

  it("Kim's phone off at the Remove is let in when back", async () => {
    const s = await waiting({ remove: false });
    await s.kim.store.close();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const kim = createPhotoStore(restarted(s.kim.deps));
    await kim.ready();
    await acceptLetsIn(s, { admin: s.admin.store, kim });
    await kim.close();
    await s.close();
  }, 30_000);

  it("Anna's phone off when Kim asked: listed after the Remove, and Accept lets her in", async () => {
    const s = await album();
    const kim = phone(s.hub, "Kim");
    await kim.store.ready();
    const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    const ask = { code: folder.invite!.code, owner: identityOf(s.admin) };
    await s.admin.store.close();
    expect((await kim.store.ask(ask))[0]).toBeNull();
    const admin = createPhotoStore(restarted(s.admin.deps));
    await admin.ready();
    expect((await admin.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await acceptLetsIn({ ...s, folder }, { admin, kim: kim.store });
    await admin.close();
    for (const p of [kim, s.nils, s.ben, s.vera]) await p.store.close();
  }, 30_000);

  it("an Accept tapped with an upper-case key during the Remove still lets them in", async () => {
    const s = await waiting({ remove: false });
    const removing = s.admin.store.removeMember(s.folderId, s.keys.ben);
    const accepting = s.admin.store.respond(s.folderId, s.key.toUpperCase(), true, "reader");
    expect((await removing)[0]).toBeNull();
    expect((await accepting)[0]).toBeNull();
    const newKey = s.record().shareKey;
    await until(async () =>
      (await s.kim.store.folders()).folders.some((f) => f.shareKey === newKey),
    );
    await s.kim.store.close();
    await s.close();
  });

  it("Turn off clears a request kept by an earlier build", async () => {
    const s = await waiting({ remove: false });
    await s.admin.store.close();
    // As an earlier build saved it: the Remove replaced the link and held Kim's request.
    const saved = savedAlbums(s.admin.deps);
    const code = s.folder.invite!.code;
    const invite = { code: "c".repeat(64) };
    const held = { invite, retiredInvites: [code], heldAsks: { [identityOf(s.kim)]: code } };
    Object.assign(
      saved.folders.find((f) => f.id === s.folderId)!,
      held,
    );
    const file = join(s.admin.deps.storageDir, "justus.json");
    s.admin.deps.fs.writeFileSync(file, JSON.stringify(saved));
    const admin = createPhotoStore(restarted(s.admin.deps));
    await admin.ready();
    await until(async () => (await admin.requests()).requests.length === 1, 10_000);
    expect((await admin.requests()).requests).toHaveLength(1);
    expect((await admin.turnOffInvite(s.folderId))[0]).toBeNull();
    expect((await admin.requests()).requests).toHaveLength(0);
    await until(async () => (await s.kim.store.folders()).asks?.[0]?.status === "linkOff", 10_000);
    expect((await s.kim.store.folders()).asks?.[0]?.status).toBe("linkOff");
    expect(s.record().heldAsks).toBeUndefined();
    await admin.close();
    for (const p of [s.kim, s.nils, s.ben, s.vera]) await p.store.close();
  }, 30_000);
});

describe("a Remove cut short", () => {
  /** Makes the Admin's phone fail to write one of the album's files until `mend()`. */
  async function failWrites(s: Awaited<ReturnType<typeof album>>, broken: string) {
    const { shareKey } = s.record();
    const albumKey = albumKeyFor(s.admin.deps, { driveKey: shareKey });
    const drive = (await s.admin.deps.drives.open(shareKey, { timeoutMs: 1000, albumKey }))[1]!;
    const put = drive.put.bind(drive);
    let failing = true;
    drive.put = async (path: string, ...rest: never[]) => {
      if (failing && path === broken) throw new Error("disk full");
      return put(path, ...rest);
    };
    return () => {
      failing = false;
    };
  }

  const listedKeys = async (store: ReturnType<typeof createPhotoStore>) =>
    (await store.status()).members.map((m: { key: string }) => m.key);

  it.each([
    ["ben", "/members.json"],
    ["vera", "/viewers.json"],
  ] as const)(
    "takes nobody off when %s's list cannot be written, and a retry does",
    async (who, file) => {
      const s = await album();
      const before = await listedKeys(s.admin.store);
      const mend = await failWrites(s, file);
      // A Collaborator's failed write is thrown, a Viewer's is returned.
      const failed = await s.admin.store.removeMember(s.folderId, s.keys[who]).then(
        ([error]) => error,
        (thrown: Error) => thrown,
      );
      expect(failed?.message).toMatch(/disk full/);
      expect(await listedKeys(s.admin.store)).toEqual(before);
      expect(s.record().moveOwed).toBeUndefined();
      mend();
      expect((await s.admin.store.removeMember(s.folderId, s.keys[who]))[0]).toBeNull();
      expect(await listedKeys(s.admin.store)).toEqual(
        before.filter((key: string) => key !== s.keys[who]),
      );
      await s.close();
    },
  );

  it("is finished by the phone itself after a restart once the list is written", async () => {
    const s = await album();
    await failWrites(s, "/removed-people.json");
    const [error] = await s.admin.store.removeMember(s.folderId, s.keys.vera);
    expect(error?.code).toBe(ErrorCode.HOST_ERROR);
    expect(s.record().moveOwed).toEqual([s.keys.vera]);
    await s.admin.store.close();
    const again = createPhotoStore(restarted(s.admin.deps));
    await again.ready();
    // Nobody has to press Remove again.
    await until(() => s.record().moveOwed === undefined, 10_000);
    expect(s.record().moveOwed).toBeUndefined();
    expect(await listedKeys(again)).not.toContain(s.keys.vera);
    const notice = async () => (await s.vera.store.folders()).folders[0]!.notice?.kind;
    await until(async () => (await notice()) === "removed", 10_000);
    expect(await notice()).toBe("removed");
    await again.close();
    for (const p of [s.nils, s.ben, s.vera]) await p.store.close();
  }, 30_000);
});

describe("the removed phone sees the album turn read-only", () => {
  const albumOf = async (p: ReturnType<typeof phone>) => (await p.store.folders()).folders[0]!;
  const noticeOf = async (p: ReturnType<typeof phone>) => (await albumOf(p)).notice;

  it("a removed Collaborator turns read-only and keeps both photos", async () => {
    const s = await album();
    const benId = (await albumOf(s.ben)).id;
    expect((await s.ben.store.addBytes("ben.jpg", smallPhoto(1, 2, 3), benId))[0]).toBeNull();
    expect((await s.admin.store.addBytes("anna.jpg", smallPhoto(4, 5, 6)))[0]).toBeNull();
    await until(async () => (await s.ben.store.list({ all: true })).length === 2);
    const annas = (await s.ben.store.list({ all: true })).find((p) => p.name === "anna.jpg")!;
    await s.ben.server.getForTest(new URL(annas.url).pathname);
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    const folder = await albumOf(s.ben);
    expect(folder.notice).toEqual({ kind: "removed" });
    expect(folder.role).toBe("reader");
    const names = (await s.ben.store.list({ all: true })).map((p) => p.name).sort();
    expect(names).toEqual(["anna.jpg", "ben.jpg"]);
    const added = await s.ben.store.addBytes("late.jpg", smallPhoto(9), benId);
    expect(added[0]!.code).toBe(PhotoError.NOT_A_MEMBER);
    await s.close();
  }, 40_000);

  it("review923: a removed phone still has the album status with two adders and Anna's colour", async () => {
    const s = await album();
    const benId = (await albumOf(s.ben)).id;
    expect((await s.ben.store.addBytes("ben.jpg", smallPhoto(1, 2, 3), benId))[0]).toBeNull();
    expect((await s.admin.store.addBytes("anna.jpg", smallPhoto(4, 5, 6)))[0]).toBeNull();
    await until(async () => (await s.ben.store.list({ all: true })).length === 2);
    const annas = (await s.ben.store.list({ all: true })).find((p) => p.name === "anna.jpg")!;
    await s.ben.server.getForTest(new URL(annas.url).pathname);
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    const status = await s.ben.store.status();
    const photos = await s.ben.store.list({ all: true });
    const adders = [...new Set(photos.map((p) => p.member.key))];
    expect(status.folder.id).toBe(benId);
    expect(adders).toHaveLength(2);
    // Anna's photo has her Members colour, so the web draws a dot on every tile.
    expect(
      status.members.find((m: { name: string; color?: number }) => m.name === "Anna")?.color,
    ).toBe(0);
    await s.close();
  }, 40_000);

  it("a removed Viewer gets the notice", async () => {
    const s = await album();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.vera))[0]).toBeNull();
    await until(async () => (await noticeOf(s.vera))?.kind === "removed", 15_000);
    expect(await noticeOf(s.vera)).toEqual({ kind: "removed" });
    await s.close();
  }, 40_000);

  it("a Collaborator who stays never gets the notice", async () => {
    const s = await album();
    const nilsId = (await albumOf(s.nils)).id;
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    const nils = (await s.nils.store.folders()).folders.find((f) => f.id === nilsId)!;
    expect(nils.notice).toBeUndefined();
    expect(nils.role).toBe("member");
    await s.close();
  }, 40_000);

  it("the notice, the role and the own photo survive a restart", async () => {
    const s = await album();
    const benId = (await albumOf(s.ben)).id;
    await s.ben.store.addBytes("ben.jpg", smallPhoto(1, 2, 3), benId);
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    await s.ben.store.close();
    const again = createPhotoStore(restarted(s.ben.deps));
    await again.ready();
    const folder = (await again.folders()).folders[0]!;
    expect(folder.notice).toEqual({ kind: "removed" });
    expect(folder.role).toBe("reader");
    expect((await again.list({ all: true })).map((p) => p.name)).toContain("ben.jpg");
    await again.close();
    for (const p of [s.admin, s.nils, s.vera]) await p.store.close();
  }, 40_000);

  const REGISTRY = "/members.json";
  const oldDriveOf = async (s: Awaited<ReturnType<typeof album>>, shareKey: string) =>
    (
      await s.admin.deps.drives.open(shareKey, {
        timeoutMs: 1000,
        albumKey: albumKeyFor(s.admin.deps, { driveKey: shareKey }),
      })
    )[1]!;

  it("stays read-only when the old registry still lists the removed phone", async () => {
    const s = await album();
    const oldDrive = await oldDriveOf(s, s.record().shareKey);
    const listed = (await oldDrive.readSmall(REGISTRY, 1 << 20))!;
    expect(JSON.parse(listed).members[s.keys.ben]).toBeDefined();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    await oldDrive.put(REGISTRY, Buffer.from(listed));
    await sleep(1_500);
    const folder = await albumOf(s.ben);
    expect(folder.role).toBe("reader");
    expect(folder.notice).toEqual({ kind: "removed" });
    const added = await s.ben.store.addBytes("late.jpg", smallPhoto(9), folder.id);
    expect(added[0]!.code).toBe(PhotoError.NOT_A_MEMBER);
    await s.close();
  }, 40_000);

  it("a restart with the registry still listing the phone stays read-only", async () => {
    const s = await album();
    const oldDrive = await oldDriveOf(s, s.record().shareKey);
    const listed = (await oldDrive.readSmall(REGISTRY, 1 << 20))!;
    await s.admin.store.removeMember(s.folderId, s.keys.ben);
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    await oldDrive.put(REGISTRY, Buffer.from(listed));
    await s.ben.store.close();
    const again = createPhotoStore(restarted(s.ben.deps));
    await again.ready();
    const folder = (await again.folders()).folders[0]!;
    expect(folder.role).toBe("reader");
    expect(folder.notice).toEqual({ kind: "removed" });
    await again.close();
    for (const p of [s.admin, s.nils, s.vera]) await p.store.close();
  }, 40_000);

  it("a phone that was off when it was removed hears it at start-up", async () => {
    const s = await album();
    await s.ben.store.close();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const again = createPhotoStore(restarted(s.ben.deps));
    await again.ready();
    await until(async () => (await again.folders()).folders[0]?.notice?.kind === "removed", 15_000);
    const folder = (await again.folders()).folders[0]!;
    expect(folder.notice).toEqual({ kind: "removed" });
    expect(folder.role).toBe("reader");
    await again.close();
    for (const p of [s.admin, s.nils, s.vera]) await p.store.close();
  }, 40_000);

  it("hearing it clears a pending badge", async () => {
    const s = await album();
    await s.ben.store.close();
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const file = join(s.ben.deps.storageDir, "justus.json");
    const saved = JSON.parse(s.ben.deps.fs.readFileSync(file, "utf8"));
    for (const f of saved.folders) f.pending = true;
    s.ben.deps.fs.writeFileSync(file, JSON.stringify(saved));
    const again = createPhotoStore(restarted(s.ben.deps));
    await again.ready();
    await until(async () => (await again.folders()).folders[0]?.notice?.kind === "removed", 15_000);
    const folder = (await again.folders()).folders[0]!;
    expect(folder.notice).toEqual({ kind: "removed" });
    expect(folder.pending).toBeFalsy();
    await again.close();
    for (const p of [s.admin, s.nils, s.vera]) await p.store.close();
  }, 40_000);

  it("Remove works on a full phone, as it copies nothing", async () => {
    const s = await album();
    await s.admin.store.addBytes("mine.jpg", smallPhoto(1, 2, 3), s.folderId);
    const real = s.admin.deps.fs.statfsSync;
    s.admin.deps.fs.statfsSync = (dir: string) => ({ ...real(dir), bavail: 1 });
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    const members = (await s.admin.store.status()).members as { key: string }[];
    expect(members).toHaveLength(3);
    expect(members.some((m) => m.key === s.keys.ben)).toBe(false);
    expect((await s.admin.store.list({ all: true })).map((p) => p.name)).toEqual(["mine.jpg"]);
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    expect(await noticeOf(s.ben)).toEqual({ kind: "removed" });
    await s.close();
  }, 40_000);

  it("Remove fails with HOST_ERROR when the note cannot be written, and a retry succeeds", async () => {
    const s = await album();
    const drive = await oldDriveOf(s, s.record().shareKey);
    const put = drive.put.bind(drive);
    let broken = true;
    drive.put = async (path: string, ...rest: never[]) => {
      if (broken && path === "/removed-people.json") throw new Error("disk full");
      return put(path, ...rest);
    };
    const failed = await s.admin.store.removeMember(s.folderId, s.keys.ben);
    expect(failed[0]!.code).toBe(ErrorCode.HOST_ERROR);
    broken = false;
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await until(async () => (await noticeOf(s.ben))?.kind === "removed", 15_000);
    expect((await noticeOf(s.ben))?.kind).toBe("removed");
    await s.close();
  }, 40_000);
});

describe("away when removed", () => {
  const albumOf = async (p: ReturnType<typeof phone>) => (await p.store.folders()).folders[0]!;
  const names = async (p: ReturnType<typeof phone>) =>
    (await p.store.list({ all: true })).map((x) => x.name).sort();

  async function benHearsWhileNilsIsAway() {
    const s = await album();
    const nilsId = (await albumOf(s.nils)).id;
    expect((await s.nils.store.addBytes("nils.jpg", smallPhoto(7), nilsId))[0]).toBeNull();
    await until(async () => (await names(s.ben)).includes("nils.jpg"));
    const nilsPhoto = (await s.ben.store.list({ all: true })).find((x) => x.name === "nils.jpg")!;
    await s.ben.server.getForTest(new URL(nilsPhoto.url).pathname);
    setFakeNodeConnected({ hub: s.hub, node: s.nils.node, connected: false });
    expect((await s.admin.store.removeMember(s.folderId, s.keys.ben))[0]).toBeNull();
    await until(async () => (await albumOf(s.ben)).notice?.kind === "removed", 15_000);
    setFakeNodeConnected({ hub: s.hub, node: s.admin.node, connected: false });
    setFakeNodeConnected({ hub: s.hub, node: s.ben.node, connected: false });
    setFakeNodeConnected({ hub: s.hub, node: s.nils.node, connected: true });
    return { s, nilsId };
  }

  it("the removed phone never lists a photo added after it heard", async () => {
    const { s, nilsId } = await benHearsWhileNilsIsAway();
    // Nils's phone has not heard of the Remove and cannot ask the Admin's, which is off.
    const [error] = await s.nils.store.addBytes("late.jpg", smallPhoto(9), nilsId);
    expect(error).toBeNull();
    setFakeNodeConnected({ hub: s.hub, node: s.ben.node, connected: true });
    await sleep(3_000);
    expect(await names(s.ben)).toEqual(["nils.jpg"]);
    await s.close();
  }, 40_000);

  it("the kept versions survive a restart", async () => {
    const { s, nilsId } = await benHearsWhileNilsIsAway();
    const [error] = await s.nils.store.addBytes("late.jpg", smallPhoto(9), nilsId);
    expect(error).toBeNull();
    const saved = JSON.parse(
      s.ben.deps.fs.readFileSync(join(s.ben.deps.storageDir, "justus.json"), "utf8"),
    );
    expect(Object.keys(saved.folders[0].keptUntil).length).toBeGreaterThan(0);
    await s.ben.store.close();
    setFakeNodeConnected({ hub: s.hub, node: s.ben.node, connected: true });
    const again = createPhotoStore(restarted(s.ben.deps));
    await again.ready();
    await sleep(3_000);
    expect((await again.list({ all: true })).map((x) => x.name).sort()).toEqual(["nils.jpg"]);
    await again.close();
    for (const p of [s.admin, s.nils, s.vera]) await p.store.close();
  }, 40_000);
});

describe("an Accept or a Remove during a Remove", () => {
  async function asking() {
    const s = await album();
    const kim = phone(s.hub, "Kim");
    await kim.store.ready();
    const folder = (await s.admin.store.folders()).folders.find((f) => f.id === s.folderId)!;
    const [askErr] = await kim.store.ask({
      code: folder.invite!.code,
      owner: identityOf(s.admin),
    });
    expect(askErr).toBeNull();
    let key = "";
    await until(async () => {
      key = (await s.admin.store.requests()).requests[0]?.requesterKey ?? "";
      return key !== "";
    });
    expect(key).not.toBe("");
    const status = () => (kim.store.debugState() as { asks: { status: string }[] }).asks[0]?.status;
    return { ...s, kim, key, status };
  }

  /** Pauses the Remove on the Admin's phone as it writes the note of removed people. */
  async function holdRemove(s: Awaited<ReturnType<typeof album>>) {
    const { shareKey } = s.record();
    const [, drive] = await s.admin.deps.drives.open(shareKey, {
      timeoutMs: 1000,
      albumKey: albumKeyFor(s.admin.deps, { driveKey: shareKey }),
    });
    const put = drive!.put.bind(drive);
    let reached = false;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    drive!.put = async (path: string, ...rest: never[]) => {
      if (path === "/removed-people.json") {
        reached = true;
        await gate;
      }
      return put(path, ...rest);
    };
    return { reached: () => reached, release: () => release() };
  }

  async function kimIsIn(s: Awaited<ReturnType<typeof asking>>) {
    const { shareKey } = s.record();
    const kims = async () =>
      (await s.kim.store.folders()).folders.find((f) => f.shareKey === shareKey && !f.pending);
    await until(async () => (await kims()) !== undefined);
    expect(await kims()).toBeDefined();
  }

  it.each(["member", "reader"] as const)(
    "Accept tapped during a Remove lets them in (%s)",
    async (role) => {
      const s = await asking();
      const hold = await holdRemove(s);
      const removing = s.admin.store.removeMember(s.folderId, s.keys.ben);
      await until(() => hold.reached());
      expect(hold.reached()).toBe(true);
      let settled = false;
      const accepting = s.admin.store.respond(s.folderId, s.key, true, role).then((r) => {
        settled = true;
        return r;
      });
      await sleep(100);
      expect(settled).toBe(false);
      hold.release();
      expect((await removing)[0]).toBeNull();
      expect((await accepting)[0]).toBeNull();
      await kimIsIn(s);
      const members = (await s.admin.store.status()).members as {
        key: string;
        viewer?: boolean;
      }[];
      const row = members.find((m) => m.key === s.key);
      expect(row).toBeDefined();
      expect(Boolean(row?.viewer)).toBe(role === "reader");
      expect(members.some((m) => m.key === s.keys.ben)).toBe(false);
      await s.kim.store.close();
      await s.close();
    },
  );

  it("Decline tapped during a Remove reaches them", async () => {
    const s = await asking();
    const hold = await holdRemove(s);
    const removing = s.admin.store.removeMember(s.folderId, s.keys.ben);
    await until(() => hold.reached());
    expect(hold.reached()).toBe(true);
    const declining = s.admin.store.respond(s.folderId, s.key, false);
    hold.release();
    expect((await removing)[0]).toBeNull();
    expect((await declining)[0]).toBeNull();
    await until(() => s.status() === "declined");
    expect(s.status()).toBe("declined");
    await s.kim.store.close();
    await s.close();
  });

  it("a Remove tapped right after an Accept keeps the removed person out", async () => {
    const s = await asking();
    const accepting = s.admin.store.respond(s.folderId, s.key, true, "member");
    const removing = s.admin.store.removeMember(s.folderId, s.keys.ben);
    expect((await accepting)[0]).toBeNull();
    expect((await removing)[0]).toBeNull();
    const members = (await s.admin.store.status()).members as { key: string }[];
    expect(members.some((m) => m.key === s.keys.ben)).toBe(false);
    await kimIsIn(s);
    await s.kim.store.close();
    await s.close();
  });
});
