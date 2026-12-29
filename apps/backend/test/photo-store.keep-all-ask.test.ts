/**
 * Asking to join with a keep-everything choice: the choice is saved with the
 * ask, never reaches the outbox file, and the album made from an accepted ask
 * starts with `keepAll` on (off again when switched off in the album menu).
 */
import { describe, expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive } from "../src/ports/drive-store.ts";
import { albumKeyFor, createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import {
  type FakeStoreDeps,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";

function buildStore(name: string, hub: FakeHub, isFriend?: (identity: string) => boolean) {
  const deps = fakeStoreDeps({ hub, deviceName: name, isFriend });
  return { store: createPhotoStore(deps), deps };
}

const identityOf = (s: { store: { debugState(): unknown } }) =>
  (s.store.debugState() as { identityDrive: string }).identityDrive;

async function until(done: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  for (let waited = 0; waited < ms && !(await done()); waited += 10) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

async function scenario(joinerIsFriend?: (identity: string) => boolean) {
  const hub = createFakeHub();
  const admin = buildStore("Admin", hub);
  const joiner = buildStore("Joiner", hub, joinerIsFriend);
  await admin.store.ready();
  await joiner.store.ready();
  const created = await admin.store.createFolder("Trip");
  const { id: folderId, shareKey, invite } = created[1]!.folder;
  const owner = identityOf(admin);
  const outboxKey = identityOf(joiner);
  const outbox = await openDrive(joiner, outboxKey);
  const adminTopic = admin.deps.drives.discoveryKeyOf(owner);
  return {
    hub,
    admin,
    joiner,
    outbox,
    outboxKey,
    adminTopic,
    folderId,
    shareKey,
    invite: invite!,
    owner,
    close: async () => {
      await admin.store.close();
      await joiner.store.close();
    },
  };
}

type Scene = Awaited<ReturnType<typeof scenario>>;

/** Closes the joiner and opens it again on the same saved state. */
async function restartJoiner(s: Scene) {
  await s.joiner.store.close();
  s.joiner.deps = restarted(s.joiner.deps);
  s.joiner.store = createPhotoStore(s.joiner.deps);
  await s.joiner.store.ready();
}

/** The drive object the store itself holds, so a test can read its files. */
async function openDrive(on: { deps: FakeStoreDeps }, key: string): Promise<Drive> {
  const albumKey = albumKeyFor(on.deps, { driveKey: key });
  const [err, drive] = await on.deps.drives.open(key, { timeoutMs: 1_000, albumKey });
  if (err || !drive) throw err ?? new Error("drive did not open");
  return drive;
}

async function outboxText(drive: Drive): Promise<string> {
  return (await drive.readSmall("/requests.json", 1 << 20)) ?? "";
}

/** The joiner's outbox once its ask is filed: Ask returns before the write. */
async function filedOutbox(s: { outbox: Drive }): Promise<string> {
  await until(async () => (await outboxText(s.outbox)).includes("sealedKey"));
  return outboxText(s.outbox);
}

/** The joiner's saved state file, read straight from its storage. */
function savedState(s: Scene) {
  const file = join(s.joiner.deps.storageDir, "justus.json");
  return JSON.parse(s.joiner.deps.fs.readFileSync(file, "utf8"));
}

/** The Admin accepts the joiner's filed ask; resolves once the joiner has the album as a Member. */
async function acceptPending(s: Scene) {
  const joinerIdentity = s.joiner.store.identity();
  let requesterKey = "";
  await until(async () => {
    const { requests } = await s.admin.store.requests();
    requesterKey = requests.find((r) => r.requesterIdentity === joinerIdentity)?.requesterKey ?? "";
    return requesterKey !== "";
  });
  const approved = await s.admin.store.respond(s.folderId, requesterKey, true, "member");
  if (approved[0]) throw approved[0];
  await until(async () =>
    (await s.joiner.store.folders()).folders.some(
      (f) => f.shareKey === s.shareKey && f.role === "member",
    ),
  );
}

async function declineAsk(s: Scene) {
  const joinerIdentity = s.joiner.store.identity();
  let requesterKey = "";
  await until(async () => {
    const { requests } = await s.admin.store.requests();
    requesterKey = requests.find((r) => r.requesterIdentity === joinerIdentity)?.requesterKey ?? "";
    return requesterKey !== "";
  });
  const declined = await s.admin.store.respond(s.folderId, requesterKey, false);
  if (declined[0]) throw declined[0];
  await until(async () =>
    (await s.joiner.store.folders()).asks.some((a) => a.status === "declined"),
  );
}

/** The joiner's album made from the accepted ask. */
async function joinedAlbum(s: Scene) {
  const { folders } = await s.joiner.store.folders();
  return folders.find((f) => f.shareKey === s.shareKey && f.role === "member");
}

describe("ask with a keep-everything choice", () => {
  it("saves the choice with the ask and shows it in the ask summary", async () => {
    const s = await scenario();
    const asked = await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    expect(asked[0]).toBeNull();
    expect(asked[1]!.ask.keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    const { asks } = await s.joiner.store.folders();
    expect(asks[0]!.keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    expect(savedState(s).asks[0].keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    await s.close();
  });

  it("keeps the choice after a restart while the ask waits", async () => {
    const s = await scenario();
    await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    await restartJoiner(s);
    expect((await s.joiner.store.folders()).asks[0]!.keepAll).toEqual({
      mobileData: true,
      skipsBigVideos: true,
    });
    await s.close();
  });

  it("loads a saved ask without the field as having no keepAll", async () => {
    const s = await scenario();
    await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    await s.joiner.store.close();
    const file = join(s.joiner.deps.storageDir, "justus.json");
    const saved = savedState(s);
    for (const ask of saved.asks) delete ask.keepAll;
    s.joiner.deps.fs.writeFileSync(file, JSON.stringify(saved));
    s.joiner.deps = restarted(s.joiner.deps);
    s.joiner.store = createPhotoStore(s.joiner.deps);
    await s.joiner.store.ready();
    const [ask] = (await s.joiner.store.folders()).asks;
    expect(ask!.status).toBe("waiting");
    expect(ask).not.toHaveProperty("keepAll");
    await s.close();
  });

  it("asking again without a choice keeps the earlier choice", async () => {
    const s = await scenario();
    await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    const again = await s.joiner.store.ask({ code: s.invite.code, owner: s.owner });
    expect(again[0]).toBeNull();
    expect(again[1]!.ask.keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    expect((await s.joiner.store.folders()).asks).toHaveLength(1);
    expect((await s.joiner.store.folders()).asks[0]!.keepAll).toEqual({
      mobileData: true,
      skipsBigVideos: true,
    });
    await s.close();
  });

  it("asking again with keepAll false clears the earlier choice", async () => {
    const s = await scenario();
    await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    await declineAsk(s);
    const again = await s.joiner.store.ask({ code: s.invite.code, owner: s.owner, keepAll: false });
    expect(again[0]).toBeNull();
    expect(again[1]!.ask).not.toHaveProperty("keepAll");
    expect((await s.joiner.store.folders()).asks).toHaveLength(1);
    expect((await s.joiner.store.folders()).asks[0]).not.toHaveProperty("keepAll");
    await joinThroughAsk(s.admin.store, s.folderId, s.joiner.store, s.shareKey);
    expect(await joinedAlbum(s)).not.toHaveProperty("keepAll");
    await s.close();
  });

  it("never writes the choice to the outbox file", async () => {
    const s = await scenario();
    await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    const text = await filedOutbox(s);
    expect(JSON.parse(text).requests[`invite:${s.invite.code}`]).toBeDefined();
    expect(text).not.toContain("keepAll");
    await s.close();
  });

  it("an accepted album starts with the choice of the ask", async () => {
    const s = await scenario();
    await joinThroughAsk(s.admin.store, s.folderId, s.joiner.store, s.shareKey, {
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    expect((await joinedAlbum(s))?.keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    await s.close();
  });

  it("an album accepted after a restart while waiting still starts with keepAll", async () => {
    const s = await scenario();
    await s.joiner.store.ask({
      code: s.invite.code,
      owner: s.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    await restartJoiner(s);
    await acceptPending(s);
    expect((await joinedAlbum(s))?.keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    await s.close();
  });

  it("an ask without the choice gives an album with no keepAll", async () => {
    const s = await scenario();
    await joinThroughAsk(s.admin.store, s.folderId, s.joiner.store, s.shareKey);
    expect(await joinedAlbum(s)).toBeDefined();
    expect(await joinedAlbum(s)).not.toHaveProperty("keepAll");
    await s.close();
  });

  it("an album switched off in the album menu stays off after a restart", async () => {
    const s = await scenario();
    await joinThroughAsk(s.admin.store, s.folderId, s.joiner.store, s.shareKey, {
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    const album = await joinedAlbum(s);
    const off = await s.joiner.store.setKeepAll({
      folderId: album!.id,
      isOn: false,
      mobileData: false,
    });
    expect(off[0]).toBeNull();
    await restartJoiner(s);
    expect(await joinedAlbum(s)).not.toHaveProperty("keepAll");
    await s.close();
  });

  it("taking a friend's invite with no earlier ask gives an album with the join sheet's downloads", async () => {
    const scene = await scenario(() => true);
    await scene.admin.store.offerAlbum(scene.folderId, identityOf(scene.joiner));
    const offer = await firstOffer(scene);
    const [error, taken] = await scene.joiner.store.joinOffer(offer.code, offer.owner);
    if (error || !taken) throw error ?? new Error("invite was not taken");
    await until(async () => (await joinedAlbum(scene)) !== undefined);
    expect((await joinedAlbum(scene))?.keepAll).toEqual({
      mobileData: false,
      skipsBigVideos: true,
    });
    await scene.close();
  });

  it("taking a friend's invite after an earlier ask gives an album with the earlier choice", async () => {
    const scene = await scenario(() => true);
    await scene.joiner.store.ask({
      code: scene.invite.code,
      owner: scene.owner,
      keepAll: { mobileData: true, skipsBigVideos: true },
    });
    await declineAsk(scene);
    await scene.admin.store.offerAlbum(scene.folderId, identityOf(scene.joiner));
    const offer = await firstOffer(scene);
    const [error, taken] = await scene.joiner.store.joinOffer(offer.code, offer.owner);
    if (error || !taken) throw error ?? new Error("invite was not taken");
    await until(async () => (await joinedAlbum(scene)) !== undefined);
    expect((await joinedAlbum(scene))?.keepAll).toEqual({ mobileData: true, skipsBigVideos: true });
    await scene.close();
  });
});

/** The first invite the joiner has been offered; waits until it arrives. */
async function firstOffer(scene: Scene): Promise<{ code: string; owner: string }> {
  let found: { code: string; owner: string } | undefined;
  await until(async () => {
    found = (await scene.joiner.store.folders()).offers[0];
    return found !== undefined;
  });
  if (!found) throw new Error("the invite did not arrive");
  return found;
}
