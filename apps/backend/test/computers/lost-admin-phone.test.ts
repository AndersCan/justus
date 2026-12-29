/** The Admin's lost phone, the new one that gets the albums back, and who leads them then: nobody. On fake devices. */
import { afterEach, describe, expect, it } from "vite-plus/test";
import { identityMessage } from "../../src/membership/records.ts";
import { PhotoError } from "../../src/photo-error.ts";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import { type FakeStoreDeps, fakeStoreDeps, joinAsMember } from "../fakes/fake-store-deps.ts";
import { createFakeHub } from "../fakes/fake-world.ts";
import { changeSaved, leadingWord, sayLeads } from "../fakes/leading-phone.ts";
import {
  addPhoto,
  albumOf,
  albumOfNewPhone,
  answer,
  closeDevices,
  type Device,
  expectPhotos,
  identityOf,
  isLedByLostPhone,
  isToldShutOut,
  letIn,
  type LostPhone,
  lostPhone,
  ownAlbumDrive,
  peopleOn,
  phonesHeardOf,
  photosOn,
  savedAlbum,
  savedText,
  settle,
  start,
  startAgain,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";
import { albumKeyIn } from "../p2p-scenarios.ts";

afterEach(closeDevices);

interface JsonFile {
  path: string;
  value: object;
}

function putJson(drive: Drive, file: JsonFile): Promise<unknown> {
  return drive.put(file.path, Buffer.from(JSON.stringify(file.value)));
}

interface ConnectionsOptions {
  to: Device;
}

type DebugConnections = { connections: { conn: number; identityKey: string | null }[] };

function connectionsTo(from: Device, options: ConnectionsOptions): number[] {
  const { connections } = from.store.debugState() as DebugConnections;
  const theirs = connections.filter(({ identityKey }) => identityKey === identityOf(options.to));
  return theirs.map(({ conn }) => conn);
}

/** What the album lets the person at that device do now. */
async function roleOn(device: Device): Promise<string | undefined> {
  const { folders } = await device.store.folders();
  return folders[0]?.role;
}

async function ledByLostPhoneOn(device: Device): Promise<string | undefined> {
  const { folders } = await device.store.folders();
  return folders[0]?.ledByLostPhone;
}

/** Everything only an album's Admin may do, tried on that device. */
async function refusedAsAdmin(device: Device, options: { person: string }): Promise<boolean> {
  const { id } = albumOf(device);
  const { store } = device;
  const { person } = options;
  const tried = await Promise.all([
    store.removeMember(id, person),
    store.makeViewer(id, person),
    store.deleteAlbum(id),
    store.offerAlbum(id, person, "member"),
  ]);
  return tried.every(([error]) => error !== null);
}

interface SentOut {
  /** The photos the page may offer as the person's own from the old phone. */
  marked: string[];
  out: Record<string, string>;
}

/** Tries to give every photo to another app, as Share does, whatever the page would offer. */
async function sendOut(device: Device): Promise<SentOut> {
  const { id: folderId } = albumOf(device);
  const photos = await device.store.list({ all: true });
  const tried = photos.map(async ({ id, name, member }) => {
    const share = { folderId, batch: "one", memberKey: member.key };
    const [error] = await device.store.copyOut(id, share);
    return [name, error?.code ?? "sent"] as const;
  });
  const marked = photos.filter(({ fromOldPhone }) => fromOldPhone).map(({ name }) => name);
  return { marked, out: Object.fromEntries(await Promise.all(tried)) };
}

interface HeldReads {
  path: string;
  /** Reads of the file wait for it, once it is set. */
  until?: Promise<void>;
}

/** For the album as it was when the phone was lost: the new phone reads it at that version. */
function holdReads(deps: FakeStoreDeps, held: HeldReads): void {
  const openAt = deps.drives.openAt.bind(deps.drives);
  deps.drives.openAt = async (...args: Parameters<DriveStore["openAt"]>) => {
    const opened = await openAt(...args);
    const [, drive] = opened;
    if (!drive) return opened;
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
      if (asked[0] === held.path) await held.until;
      return readSmall(...asked);
    };
    return opened;
  };
}

describe("an album whose Admin lost their phone", () => {
  it("goes on without an Admin: the new phone looks, the others add", async () => {
    const { ada, fresh, ben, mac } = await lostPhone();
    expect(await roleOn(fresh)).toBe("reader");
    expect(await refusedAsAdmin(fresh, { person: albumOf(ben).driveKey })).toBe(true);
    expect(await refusedAsAdmin(ben, { person: albumOf(ben).shareKey })).toBe(true);
    // The person once, and not the phone they lost as somebody to invite.
    expect(await peopleOn(fresh)).toEqual(["Ben", "Fresh"]);
    const { members } = await fresh.store.status();
    expect(members.map(({ identity }: { identity?: string }) => identity)).not.toContain(
      identityOf(ada),
    );
    expect(await peopleOn(ben)).toEqual(["Ada", "Ben"]);
    expect(await ledByLostPhoneOn(ben)).toBe("theirs");

    await addPhoto(ben, "more.jpg");
    await expectPhotos([fresh, ben, mac], ["ada.jpg", "ben.jpg", "more.jpg"]);
    const again = await startAgain(fresh);
    await expect.poll(() => isLedByLostPhone(again), WAIT).toBe(true);
    await expectPhotos([again], ["ada.jpg", "ben.jpg", "more.jpg"]);
  }, 60_000);

  it("goes on in a new album of the new phone with the same people", async () => {
    const scene = await lostPhone();
    const { id } = await albumOfNewPhone(scene);
    const [failed] = await scene.fresh.store.addBytes("next.jpg", new Uint8Array([1, 2]), id);
    expect(failed).toBeNull();
    await expectPhotos([scene.ben, scene.mac], ["ada.jpg", "ben.jpg", "next.jpg"]);
  }, 60_000);

  it("lets the person's own photos from the lost phone out of the app once it is their phone, and never after a no", async () => {
    const refused = PhotoError.NOT_FOUND;
    let before: SentOut | undefined;
    const { ada, fresh, ben, mac } = await lostPhone({
      haveSmallCopies: true,
      async whileWaiting(waiting) {
        await expectPhotos([waiting], ["ada.jpg", "ben.jpg"]);
        before = await sendOut(waiting);
      },
    });
    expect(before).toEqual({ marked: [], out: { "ada.jpg": refused, "ben.jpg": refused } });
    const now = { marked: ["ada.jpg"], out: { "ada.jpg": "sent", "ben.jpg": refused } };
    expect(await sendOut(fresh)).toEqual(now);
    expect((await sendOut(mac)).marked).toEqual([]);
    expect((await sendOut(ben)).out).toEqual({ "ada.jpg": refused, "ben.jpg": "sent" });

    const old = await startAgain(ada);
    await answer(old, { isMine: false });
    await expect.poll(() => isLedByLostPhone(fresh), WAIT).toBe(false);
    const after = await sendOut(fresh);
    expect({ ...after, out: after.out["ada.jpg"] ?? refused }).toEqual({
      marked: [],
      out: refused,
    });
  }, 60_000);

  it("sends out no photo of the lost phone whose no comes while it is copied", async () => {
    const { ada, fresh } = await lostPhone({ haveSmallCopies: true });
    const deletes: HeldReads = { path: "/removed.json" };
    const phone = await startAgain(fresh, { limit: (deps) => holdReads(deps, deletes) });
    await expect.poll(() => isLedByLostPhone(phone), WAIT).toBe(true);
    const photo = (await phone.store.list({ all: true })).find(({ name }) => name === "ada.jpg");
    if (!photo) throw new Error("the photo is not there");

    const held = Promise.withResolvers<void>();
    deletes.until = held.promise;
    const { id: folderId } = albumOf(phone);
    const share = { folderId, batch: "one", memberKey: photo.member.key };
    const sending = phone.store.copyOut(photo.id, share);
    await answer(await startAgain(ada), { isMine: false });
    await expect.poll(() => isLedByLostPhone(phone), WAIT).toBe(false);
    held.resolve();
    const [error] = await sending;
    expect(error?.code).toBe(PhotoError.NOT_FOUND);
  }, 60_000);

  it("is the old phone's again after its no", async () => {
    const { hub, ada, fresh, ben, mac } = await lostPhone();
    const old = await startAgain(ada);
    await answer(old, { isMine: false });
    await expect.poll(() => isLedByLostPhone(fresh), WAIT).toBe(false);
    await expect.poll(() => phonesHeardOf(ben)[0]?.answers?.length, WAIT).toBe(1);
    // Said in a message of its own, after the no. Until it is heard, Mac is still Ada's computer.
    await expect.poll(() => isToldShutOut(ben, { computer: mac }), WAIT).toBe(true);
    await addPhoto(ben, "more.jpg");
    await expectPhotos([old, ben], ["ada.jpg", "ben.jpg", "more.jpg"]);
    await settle();
    const refused = { fresh: await photosOn(fresh), mac: await photosOn(mac) };
    const before = ["ada.jpg", "ben.jpg"];
    expect(refused).toEqual({ fresh: before, mac: before });
    // It leads the album as before.
    expect(await ledByLostPhoneOn(ben)).toBeUndefined();
    expect(await ledByLostPhoneOn(old)).toBeUndefined();
    const fay = await letIn(old, { hub, name: "Fay" });
    await addPhoto(fay, "fay.jpg");
    await expectPhotos([old, ben, fay], ["ada.jpg", "ben.jpg", "fay.jpg", "more.jpg"]);
    await settle();
    for (const device of [fresh, mac]) expect(await photosOn(device)).toEqual(before);
  }, 60_000);

  it("gets the photos only the old phone has once it is found, and that one gets nothing more after its yes", async () => {
    const { ada, fresh, ben, mac } = await lostPhone();
    const old = await startAgain(ada);
    await addPhoto(old, "late.jpg");
    await settle();
    for (const device of [fresh, ben, mac]) {
      expect(await photosOn(device)).toEqual(["ada.jpg", "ben.jpg"]);
    }
    await answer(old, { isMine: true });
    await expectPhotos([fresh, ben, mac], ["ada.jpg", "ben.jpg", "late.jpg"]);
    const before = await photosOn(old);
    await addPhoto(ben, "more.jpg");
    await expectPhotos([fresh, ben, mac], ["ada.jpg", "ben.jpg", "late.jpg", "more.jpg"]);
    await settle();
    expect(await photosOn(old)).toEqual(before);
    // It leads nothing any more either.
    expect(await refusedAsAdmin(old, { person: albumOf(ben).driveKey })).toBe(true);
  }, 60_000);
});

/** The new phone's own drive in the album, with an Admin's lists and an end of the album, as a test build could write. */
async function driveAsAdmin(fresh: Device): Promise<Drive> {
  const saved = savedText(fresh);
  const { shareKey } = albumOf(fresh);
  const { folders }: { folders: { selfNs?: string }[] } = JSON.parse(saved);
  const albumKey = albumKeyIn(saved, { driveKey: shareKey });
  const drive = await fresh.deps.drives.openOwn(folders[0]?.selfNs ?? "", { albumKey });
  await putJson(drive, { path: "/folder.json", value: { name: "Shared" } });
  await putJson(drive, { path: "/viewers.json", value: { version: 1, viewers: {} } });
  await putJson(drive, { path: "/deleted.json", value: { version: 1, at: Date.now() } });
  await putJson(drive, { path: "/members.json", value: { version: 1, members: {} } });
  return drive;
}

/** Nobody took the new phone for the Admin, and nobody lost the album. */
async function expectNobodyFollows(scene: LostPhone): Promise<void> {
  const { ada, fresh, ben, mac } = scene;
  for (const device of [fresh, ben, mac]) {
    expect(savedAlbum(device)?.invite?.owner).toBe(identityOf(ada));
    expect(savedAlbum(device)?.adminChain).toBeUndefined();
    expect(savedText(device)).not.toMatch(/takeovers|adminWords/);
  }
  expect(await roleOn(ben)).toBe("member");
  expect(await refusedAsAdmin(fresh, { person: albumOf(ben).driveKey })).toBe(true);
}

describe("a new phone that says it leads the album", () => {
  it("is not followed", async () => {
    const scene = await lostPhone();
    const { ada, fresh, ben } = scene;
    const { shareKey } = albumOf(fresh);
    const { key: drive } = await driveAsAdmin(fresh);
    await expect.poll(() => connectionsTo(fresh, { to: ben }).length, WAIT).toBeGreaterThan(0);
    await sayLeads(fresh, { shareKey, drive, old: identityOf(ada) });
    await settle();
    await expectNobodyFollows(scene);
    await expectPhotos([fresh, ben, scene.mac], ["ada.jpg", "ben.jpg"]);
  }, 60_000);

  it("leads nothing after an update, on any device a test build had saved it on", async () => {
    const scene = await lostPhone();
    const { hub, ada } = scene;
    const { shareKey, id } = albumOf(scene.fresh);
    const drive = await driveAsAdmin(scene.fresh);
    await drive.put("/photos/fresh.jpg", Buffer.from("fresh"), { metadata: {} });
    const old = identityOf(ada);
    const word = await leadingWord(scene.fresh, { shareKey, drive: drive.key, old });
    const owner = identityOf(scene.fresh);
    const stopped = [scene.fresh, scene.ben, scene.mac];
    for (const device of stopped) {
      await stop(device);
      const isFresh = device === scene.fresh;
      changeSaved(device, (album) => {
        const { invite } = album as { invite: object };
        const { role, driveKey, pending, ofPerson, givenAs, personDrive } = album;
        const before = { name: album.name, role, driveKey, pending, invite, ofPerson, givenAs };
        const led = isFresh
          ? { role: "creator", driveKey: drive.key, ofPerson: undefined, givenAs: undefined }
          : {};
        return {
          ...album,
          invite: isFresh ? { code: "cd".repeat(32) } : { ...invite, owner },
          adminChain: [shareKey, drive.key],
          standings: {},
          notes: undefined,
          adminWords: [word],
          takeovers: [{ word, before: { ...before, personDrive }, seen: [] }],
          ...led,
        };
      });
    }
    const [fresh, ben, mac] = [
      await startAgain(scene.fresh),
      await startAgain(scene.ben),
      await startAgain(scene.mac),
    ];
    const after = { hub, ada, fresh, ben, mac };
    await expect.poll(() => isLedByLostPhone(fresh), WAIT).toBe(true);
    expect(albumOf(fresh).id).toBe(id);
    await addPhoto(ben, "more.jpg");
    await expectPhotos([ben, mac], ["ada.jpg", "ben.jpg", "more.jpg"]);
    // What it added as the Admin it still has itself.
    await expectPhotos([fresh], ["ada.jpg", "ben.jpg", "fresh.jpg", "more.jpg"]);
    await sayLeads(fresh, { shareKey, drive: drive.key, old });
    await settle();
    await expectNobodyFollows(after);
  }, 90_000);

  it("leaves somebody it had let in with their copy, and leads nobody else", async () => {
    const scene = await lostPhone();
    const { ada, fresh, ben, mac } = scene;
    const { shareKey } = albumOf(fresh);
    const { albumKeys } = albumOf(fresh) as unknown as { albumKeys: { id: string }[] };
    const earlier = [{ key: shareKey, name: "Ada", keyId: albumKeys[0]?.id }];
    const drive = await driveAsAdmin(fresh);
    await putJson(drive, { path: "/earlier.json", value: { version: 1, earlier } });
    const { driveKey } = albumOf(ben);
    const members = { [driveKey]: { key: driveKey, name: "Ben", addedAt: 1 } };
    await putJson(drive, { path: "/members.json", value: { version: 1, members } });
    await stop(ben);
    // As a test build saved it: nothing tells that the Admin was no Admin.
    changeSaved(ben, (album) => {
      const { invite } = album as { invite: object };
      const led = { ...invite, owner: identityOf(fresh) };
      return {
        ...album,
        invite: led,
        adminChain: [shareKey, drive.key],
        earlier,
        frozenAt: undefined,
      };
    });
    const again = await startAgain(ben);
    await settle();
    expect(await photosOn(again)).toEqual(["ada.jpg", "ben.jpg"]);
    expect(await refusedAsAdmin(fresh, { person: albumOf(ben).driveKey })).toBe(true);
    for (const device of [fresh, mac]) {
      expect(savedAlbum(device)?.invite?.owner).toBe(identityOf(ada));
    }
  }, 60_000);
});

describe("an album the new phone made, in its first 30 days", () => {
  /** Eve is in it as well as Ben. */
  async function withEve() {
    const scene = await lostPhone();
    const { id, shareKey } = await albumOfNewPhone(scene);
    const eve = await start(fakeStoreDeps({ hub: scene.hub, deviceName: "Eve" }));
    await joinAsMember(scene.fresh.store, id, eve.store, shareKey);
    const saved = savedText(scene.fresh);
    const albumKey = albumKeyIn(saved, { driveKey: shareKey });
    const [error, admins] = await scene.fresh.deps.drives.open(shareKey, {
      timeoutMs: 5_000,
      albumKey,
    });
    if (error) throw error;
    return { ...scene, id, shareKey, eve, admins };
  }

  async function namesOn({ store }: Device): Promise<string[]> {
    const { folders } = await store.folders();
    return folders.map(({ name }) => name).toSorted();
  }

  it("is not deleted for the others, by it or by somebody it names Admin", async () => {
    const { fresh, ben, eve, id, admins } = await withEve();
    const eves = await ownAlbumDrive(eve);
    await putJson(eves, { path: "/members.json", value: { version: 1, members: {} } });
    await putJson(eves, { path: "/deleted.json", value: { version: 1, at: Date.now() } });
    const next = { key: eves.key, identity: identityOf(eve), name: "Eve" };
    await putJson(admins, { path: "/admin.json", value: { version: 1, next, at: 1 } });
    await settle();
    expect(await namesOn(ben)).toEqual(["Again", "Shared"]);
    expect(savedText(ben)).not.toContain(eves.key + '"]');
    expect((await fresh.store.deleteAlbum(id))[0]).toBeNull();
    await settle();
    expect(await namesOn(ben)).toEqual(["Again", "Shared"]);
  }, 60_000);

  it("is not moved by the holder the new phone's drive names", async () => {
    const { ben, eve, admins, shareKey } = await withEve();
    const [error, signed] = await eve.deps.drives.signAsIdentity(identityMessage(admins.key));
    if (error) throw error;
    const device = JSON.parse((await admins.readSmall("/device.json", 100_000)) ?? "{}");
    const { publicKey, signature } = signed;
    const eves = {
      identityKey: identityOf(eve),
      identityPublicKey: publicKey,
      identitySig: signature,
    };
    await putJson(admins, { path: "/device.json", value: { ...device, ...eves } });
    await expect.poll(() => connectionsTo(eve, { to: ben }).length, WAIT).toBeGreaterThan(0);
    await settle();
    for (const conn of connectionsTo(eve, { to: ben })) {
      eve.deps.network.sendAnswer(conn, {
        kind: "offer",
        code: "ab".repeat(32),
        albumName: "Again",
        ownerName: "Eve",
        move: { from: [shareKey], role: "member" },
      });
    }
    await settle();
    const { asks = [] }: { asks?: unknown[] } = JSON.parse(savedText(ben));
    expect(asks).toEqual([]);
  }, 60_000);
});

it("cannot leave an album that came back in the first 30 days", async () => {
  const { fresh } = await lostPhone();
  const [refused] = await fresh.store.leaveAlbum(albumOf(fresh).id);
  expect(refused?.code).toBe(PhotoError.NEW_PHONE_CANNOT_DELETE_YET);
}, 60_000);

it("follows Carol, whom an earlier version made Admin", async () => {
  let carol: Device | undefined;
  const lists: JsonFile[] = [];
  const { fresh, ben, mac } = await lostPhone({
    async beforeLost(ada, { hub }) {
      carol = await letIn(ada, { hub, name: "Carol" });
      const [admins, carols] = await Promise.all([ownAlbumDrive(ada), ownAlbumDrive(carol)]);
      const texts = ["/folder.json", "/members.json"].map(async (path) => {
        return { path, value: JSON.parse((await admins.readSmall(path, 100_000)) ?? "{}") };
      });
      lists.push(...(await Promise.all(texts)));
      const next = { key: carols.key, identity: identityOf(carol), name: "Carol" };
      await putJson(admins, { path: "/admin.json", value: { version: 1, next, at: 1 } });
      await settle();
    },
  });
  if (!carol) throw new Error("no Carol");
  // Her lists reach the others only now.
  const carols = await ownAlbumDrive(carol);
  for (const list of lists) await putJson(carols, list);
  for (const device of [fresh, ben, mac]) {
    await expect.poll(() => savedAlbum(device)?.invite?.owner, WAIT).toBe(identityOf(carol));
  }
  await expect.poll(() => isLedByLostPhone(fresh), WAIT).toBe(false);
}, 90_000);

it("a Viewer is one after a start that cannot read the lists", async () => {
  const hub = createFakeHub();
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  expect((await ada.store.createFolder("Shared"))[0]).toBeNull();
  const ben = await letIn(ada, { hub, name: "Ben" });
  await ada.store.makeViewer(albumOf(ada).id, albumOf(ben).driveKey);
  await expect.poll(() => roleOn(ben), WAIT).toBe("reader");
  function readNoLists({ drives }: FakeStoreDeps): void {
    const openDrive = drives.open.bind(drives);
    drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      const opened = await openDrive(...args);
      const [, drive] = opened;
      if (drive) {
        const read = drive.readSmall.bind(drive);
        drive.readSmall = (...asked: Parameters<Drive["readSmall"]>) => {
          const isList = ["/members.json", "/viewers.json"].includes(asked[0]);
          return isList ? new Promise(() => {}) : read(...asked);
        };
      }
      return opened;
    };
  }
  const again = await startAgain(ben, { limit: readNoLists });
  expect(await roleOn(again)).toBe("reader");
}, 60_000);
