/**
 * Friend invites that wait for a phone that is off, on fakes: turning links
 * off drops them, and a restart keeps the live ones, drops the expired and
 * filters garbage. Real-swarm delivery is in `p2p-scenarios.ts`.
 */
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { OFFER_HOLD_MS } from "../src/membership/offers.ts";
import { PhotoError } from "../src/photo-error.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, restarted } from "./fakes/fake-store-deps.ts";

const FRIEND = "a".repeat(64);
const OLD_FRIEND = "b".repeat(64);
const NEW_FRIEND = "c".repeat(64);

type Owed = {
  folders: {
    invited: string[];
    offerOwed?: Record<string, number>;
    invitedRoles?: Record<string, string>;
  }[];
};

async function waiting(role?: "reader" | "member") {
  const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Admin", offerReachMs: 50 });
  const store = createPhotoStore(deps);
  await store.ready();
  const created = await store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const offered = await store.offerAlbum(folderId, FRIEND, role);
  expect(offered[1]).toEqual({ ok: true, waiting: true });
  return { deps, store, folderId };
}

describe("waiting friend invites", () => {
  it("an invite to a phone that is off waits", async () => {
    const { store } = await waiting();
    expect((await store.folders()).folders[0].waitingFor).toEqual([FRIEND]);
    const state = store.debugState() as Owed;
    expect(Object.keys(state.folders[0].offerOwed ?? {})).toEqual([FRIEND]);
    expect(state.folders[0].invited).toEqual([]);
    await store.close();
  });

  it("an app closed while it looks for the friend's phone still asks them at the next start", async () => {
    const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Admin", offerReachMs: 60_000 });
    const store = createPhotoStore(deps);
    await store.ready();
    const created = await store.createFolder("Trip");
    void store.offerAlbum(created[1]!.folder.id, FRIEND, "reader");
    const file = join(deps.storageDir, "justus.json");
    await expect
      .poll(() => JSON.parse(deps.fs.readFileSync(file, "utf8")).folders[0].offerOwed)
      .toHaveProperty(FRIEND);
    await store.close();
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    expect((await reopened.folders()).folders[0].waitingFor).toEqual([FRIEND]);
    expect((reopened.debugState() as Owed).folders[0].invitedRoles).toEqual({ [FRIEND]: "reader" });
    await reopened.close();
  });

  it("an invite taken back while it is being sent stays taken back", async () => {
    const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Admin", offerReachMs: 300 });
    const store = createPhotoStore(deps);
    await store.ready();
    const created = await store.createFolder("Trip");
    const folderId = created[1]!.folder.id;
    const offered = store.offerAlbum(folderId, FRIEND);
    await expect
      .poll(async () => (await store.takeBackOffer(folderId, FRIEND))[0]?.code ?? "taken back")
      .toBe("taken back");
    expect((await offered)[0]).not.toBeNull();
    expect((await store.folders()).folders[0].waitingFor).toBeUndefined();
    await store.close();
  });

  /** Ada's store, whose first look at who is in the album takes until `finish`. */
  async function slowFirstLook() {
    const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Admin", offerReachMs: 50 });
    const { drives } = deps;
    let looks = Number.POSITIVE_INFINITY;
    let finish = () => {};
    const isFinished = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const openOwn = drives.openOwn.bind(drives);
    drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
      const drive = await openOwn(...args);
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = async (...asked: Parameters<typeof readSmall>) => {
        const isFirst = asked[0] === "/members.json" && (looks += 1) === 1;
        if (isFirst) await isFinished;
        return readSmall(...asked);
      };
      return drive;
    };
    const store = createPhotoStore(deps);
    await store.ready();
    const [, created] = await store.createFolder("Trip");
    const folderId = created?.folder.id ?? "";
    await new Promise((resolve) => setTimeout(resolve, 600));
    looks = 0;
    return { store, folderId, finish };
  }

  it("the first of two calls sends the invite, also when its look at the album takes longer", async () => {
    const { store, folderId, finish } = await slowFirstLook();
    const first = store.offerAlbum(folderId, FRIEND, "reader");
    const [refused] = await store.offerAlbum(folderId, FRIEND);
    expect(refused?.code).toBe(PhotoError.OFFER_PENDING);
    finish();
    expect(await first).toEqual([null, { ok: true, waiting: true }]);
    expect((store.debugState() as Owed).folders[0]?.invitedRoles).toEqual({ [FRIEND]: "reader" });
    await store.close();
  });

  it("turning links off drops the waiting invite", async () => {
    const { deps, store, folderId } = await waiting();
    await store.turnOffInvite(folderId);
    expect((await store.folders()).folders[0].waitingFor).toBeUndefined();
    expect((store.debugState() as Owed).folders[0].offerOwed ?? {}).toEqual({});
    await store.close();
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    expect((await reopened.folders()).folders[0].waitingFor).toBeUndefined();
    await reopened.close();
  });

  it("an invite still being sent when links are turned off is not kept", async () => {
    const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Admin", offerReachMs: 300 });
    const store = createPhotoStore(deps);
    await store.ready();
    const [, created] = await store.createFolder("Trip");
    const folderId = created?.folder.id ?? "";
    const sending = store.offerAlbum(folderId, FRIEND);
    // It is on its way once it is saved: before that it takes the album's new link.
    await expect
      .poll(() => (store.debugState() as Owed).folders[0]?.offerOwed ?? {})
      .toHaveProperty(FRIEND);
    expect((await store.offerAlbum(folderId, FRIEND))[0]?.code).toBe(PhotoError.OFFER_PENDING);
    await store.turnOffInvite(folderId);
    const [refused] = await sending;
    expect(refused?.code).toBe(PhotoError.FRIEND_UNREACHABLE);
    expect((await store.folders()).folders[0]?.waitingFor).toBeUndefined();
    expect((store.debugState() as Owed).folders[0]?.invited).toEqual([]);
    await store.close();
  });

  it("a restart keeps the live wait, drops the expired and filters garbage", async () => {
    const { deps, store } = await waiting();
    await store.close();
    const file = join(deps.storageDir, "justus.json");
    const saved = JSON.parse(deps.fs.readFileSync(file, "utf8"));
    saved.folders[0].offerOwed = {
      [FRIEND]: Date.now(),
      [OLD_FRIEND]: Date.now() - OFFER_HOLD_MS - 1000,
      [NEW_FRIEND]: "soon",
      "not-a-key": Date.now(),
    };
    deps.fs.writeFileSync(file, JSON.stringify(saved));
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    expect((await reopened.folders()).folders[0].waitingFor).toEqual([FRIEND]);
    expect(Object.keys((reopened.debugState() as Owed).folders[0].offerOwed ?? {})).toEqual([
      FRIEND,
    ]);
    await reopened.close();
  });
});

describe("the role of a waiting friend invite", () => {
  it("is kept across a restart", async () => {
    const { deps, store } = await waiting("reader");
    await store.close();
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    expect((reopened.debugState() as Owed).folders[0].invitedRoles).toEqual({ [FRIEND]: "reader" });
    await reopened.close();
  });

  it("is dropped when links are turned off", async () => {
    const { store, folderId } = await waiting("reader");
    await store.turnOffInvite(folderId);
    expect((store.debugState() as Owed).folders[0].invitedRoles).toEqual({});
    await store.close();
  });

  it("is dropped when the wait expires on restart", async () => {
    const { deps, store } = await waiting("reader");
    await store.close();
    const file = join(deps.storageDir, "justus.json");
    const saved = JSON.parse(deps.fs.readFileSync(file, "utf8"));
    saved.folders[0].offerOwed = { [FRIEND]: Date.now() - OFFER_HOLD_MS - 1000 };
    deps.fs.writeFileSync(file, JSON.stringify(saved));
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    expect((reopened.debugState() as Owed).folders[0].invitedRoles).toEqual({});
    await reopened.close();
  });

  it("is Collaborator when the Admin picked none", async () => {
    const { store } = await waiting();
    expect((store.debugState() as Owed).folders[0].invitedRoles).toEqual({ [FRIEND]: "member" });
    await store.close();
  });

  it("refuses a role other than reader or member and saves nothing", async () => {
    const { store, folderId } = await waiting();
    const [error] = await store.offerAlbum(folderId, OLD_FRIEND, "creator" as never);
    expect(error?.code).toBe("justus.photos/invalid-role");
    expect((store.debugState() as Owed).folders[0].invitedRoles).toEqual({ [FRIEND]: "member" });
    await store.close();
  });
});

describe("taking back one friend's invite", () => {
  it("drops a waiting invite and the drop survives a restart", async () => {
    const { deps, store, folderId } = await waiting("reader");
    expect((await store.folders()).folders[0].invitedFriends).toEqual([
      { identity: FRIEND, role: "reader" },
    ]);
    expect(await store.takeBackOffer(folderId, FRIEND)).toEqual([null, { ok: true }]);
    const check = async (s: typeof store) => {
      const folder = (await s.folders()).folders[0];
      expect(folder.invitedFriends).toBeUndefined();
      expect(folder.waitingFor).toBeUndefined();
      const saved = (s.debugState() as Owed).folders[0];
      expect(saved.offerOwed ?? {}).toEqual({});
      expect(saved.invitedRoles ?? {}).toEqual({});
    };
    await check(store);
    await store.close();
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    await check(reopened);
    await reopened.close();
  });

  it("keeps the other friends invited", async () => {
    const { store, folderId } = await waiting();
    await store.offerAlbum(folderId, OLD_FRIEND, "reader");
    await store.takeBackOffer(folderId, FRIEND);
    expect((await store.folders()).folders[0].invitedFriends).toEqual([
      { identity: OLD_FRIEND, role: "reader" },
    ]);
    await store.close();
  });

  it("a second take back is OFFER_GONE", async () => {
    const { store, folderId } = await waiting();
    await store.takeBackOffer(folderId, FRIEND);
    const [error] = await store.takeBackOffer(folderId, FRIEND);
    expect(error?.code).toBe("justus.photos/offer-gone");
    await store.close();
  });

  it("a bad key is INVALID_KEY", async () => {
    const { store, folderId } = await waiting();
    const [error] = await store.takeBackOffer(folderId, "nope");
    expect(error?.code).toBe("justus.photos/invalid-key");
    await store.close();
  });

  it("an unknown album is FOLDER_NOT_FOUND", async () => {
    const { store } = await waiting();
    const [error] = await store.takeBackOffer("missing", FRIEND);
    expect(error?.code).toBe("justus.photos/folder-not-found");
    await store.close();
  });

  it("a non-Admin album is NOT_CREATOR", async () => {
    const hub = createFakeHub();
    const admin = createPhotoStore(fakeStoreDeps({ hub, deviceName: "Admin" }));
    await admin.ready();
    const created = (await admin.createFolder("Trip"))[1]!.folder;
    const reader = createPhotoStore(fakeStoreDeps({ hub, deviceName: "Reader" }));
    await reader.ready();
    await joinThroughAsk(admin, created.id, reader, created.shareKey);
    const readerId = (await reader.folders()).folders.find(
      (f) => f.shareKey === created.shareKey,
    )!.id;
    const [error] = await reader.takeBackOffer(readerId, FRIEND);
    expect(error?.code).toBe("justus.photos/not-creator");
    await admin.close();
    await reader.close();
  });
});
