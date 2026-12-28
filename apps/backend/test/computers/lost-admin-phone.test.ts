/** The Admin's lost phone, the new one in its place, and whom each of them lets in, on fake devices. */
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  type AdminDriveText,
  type AdminWord,
  writeAdminDrive,
} from "../../src/new-phone/admin-drive.ts";
import { identityMessage } from "../../src/membership/records.ts";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import { type FakeStoreDeps, joinAsMember } from "../fakes/fake-store-deps.ts";
import {
  addPhoto,
  albumOf,
  answer,
  closeDevices,
  type Device,
  expectPhotos,
  hasNoHelper,
  identityOf,
  letIn,
  lostPhone,
  ownAlbumDrive,
  peopleOn,
  phonesHeardOf,
  photosOn,
  savedAlbum,
  savedText,
  settle,
  startAgain,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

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

describe("somebody a new phone lets in during the 30 days", () => {
  it("cannot delete the album as the Admin the new phone names", async () => {
    const { hub, ada, fresh, ben } = await lostPhone();
    const eve = await letIn(fresh, { hub, name: "Eve" });
    const [admins, eves] = await Promise.all([ownAlbumDrive(fresh), ownAlbumDrive(eve)]);
    await putJson(eves, { path: "/members.json", value: { version: 1, members: {} } });
    await putJson(eves, { path: "/deleted.json", value: { version: 1, at: Date.now() } });
    const next = { key: eves.key, identity: identityOf(eve), name: "Eve" };
    await putJson(admins, { path: "/admin.json", value: { v: 1, version: 1, next, at: 1 } });
    await settle();
    expect(albumOf(ben).invite?.owner).toBe(identityOf(fresh));
    expect(await photosOn(ben)).toEqual(["ada.jpg", "ben.jpg"]);

    const old = await startAgain(ada);
    await answer(old, { isMine: false });
    await expect.poll(() => savedAlbum(ben)?.invite?.owner, WAIT).toBe(identityOf(old));
    expect(await photosOn(ben)).toEqual(["ada.jpg", "ben.jpg"]);
  }, 60_000);

  it("cannot move the album as the holder the new phone's drive names", async () => {
    const { hub, fresh, ben } = await lostPhone();
    const eve = await letIn(fresh, { hub, name: "Eve" });
    const admins = await ownAlbumDrive(fresh);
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
        albumName: "Shared",
        ownerName: "Eve",
        move: { from: [albumOf(ben).shareKey], role: "member" },
      });
    }
    await settle();
    const { asks = [] }: { asks?: unknown[] } = JSON.parse(savedText(ben));
    expect(asks).toEqual([]);
  }, 60_000);
});

it("does not lead an album that an earlier version handed to Carol, and follows her", async () => {
  let carol: Device | undefined;
  const lists: JsonFile[] = [];
  const { fresh, ben, mac } = await lostPhone({
    isLed: false,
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
  await settle();
  expect(albumOf(fresh).role).not.toBe("creator");
  if (!carol) throw new Error("no Carol");
  // Her lists reach the others only now.
  const carols = await ownAlbumDrive(carol);
  for (const list of lists) await putJson(carols, list);
  for (const device of [fresh, ben, mac]) {
    await expect.poll(() => savedAlbum(device)?.invite?.owner, WAIT).toBe(identityOf(carol));
  }
  expect(albumOf(fresh).role).not.toBe("creator");
}, 90_000);

/** What the album lets the person at that device do now. */
async function roleOn(device: Device): Promise<string | undefined> {
  const { folders } = await device.store.folders();
  return folders[0]?.role;
}

it("follows a role that the lost phone changed last, until the new phone changes it", async () => {
  const { ada, fresh, ben, mac } = await lostPhone();
  const bens = albumOf(ben).driveKey;
  const bensDrive = await ownAlbumDrive(ben);
  const old = await startAgain(ada);
  const admins = await ownAlbumDrive(old);
  const { members } = JSON.parse((await admins.readSmall("/members.json", 100_000)) ?? "{}");
  const { [bens]: entry, ...others } = members;
  const kept = { ...entry, keptVersion: bensDrive.version() };
  // What the lost phone wrote before it was lost, and only now arrives.
  await putJson(admins, {
    path: "/viewers.json",
    value: { version: 1, viewers: { [bens]: kept } },
  });
  await putJson(admins, { path: "/members.json", value: { version: 1, members: others } });
  await expect.poll(() => roleOn(ben), WAIT).toBe("reader");
  await expectPhotos([fresh, mac], ["ada.jpg", "ben.jpg"]);

  await putJson(admins, { path: "/members.json", value: { version: 1, members } });
  await putJson(admins, { path: "/viewers.json", value: { version: 1, viewers: {} } });
  await expect.poll(() => roleOn(ben), WAIT).toBe("member");
  await addPhoto(ben, "more.jpg");
  await expectPhotos([fresh, mac], ["ada.jpg", "ben.jpg", "more.jpg"]);

  const [refused] = await fresh.store.makeViewer(albumOf(fresh).id, bens);
  expect(refused).toBeNull();
  await expect.poll(() => roleOn(ben), WAIT).toBe("reader");
  await putJson(admins, { path: "/members.json", value: { version: 1, members } });
  await settle();
  expect(await roleOn(ben)).toBe("reader");
}, 90_000);

it("takes whom a new phone let in back to the old one's lists after a no, and not before", async () => {
  const { hub, ada, fresh, ben } = await lostPhone();
  let eve = await letIn(fresh, { hub, name: "Eve" });
  await addPhoto(eve, "eve.jpg");
  await expectPhotos([fresh, ben], ["ada.jpg", "ben.jpg", "eve.jpg"]);
  // Now that Eve knows Ada her phone hears of the new one, and waits a day itself before it follows it.
  await stop(eve);
  eve = await startAgain({
    ...eve,
    deps: { ...eve.deps, isFriend: (identity) => identity === identityOf(ada) },
  });
  await expect.poll(() => phonesHeardOf(eve).length, WAIT).toBe(1);
  await expect.poll(() => savedAlbum(eve)?.adminWords?.length, WAIT).toBe(1);
  await settle();
  expect(albumOf(eve).invite?.owner).toBe(identityOf(fresh));

  const old = await startAgain(ada);
  await answer(old, { isMine: false });
  await expect.poll(() => savedAlbum(ben)?.invite?.owner, WAIT).toBe(identityOf(old));
  const { id, shareKey } = albumOf(old);
  await joinAsMember(old.store, id, eve.store, shareKey);
  await expect.poll(() => savedAlbum(eve)?.invite?.owner, WAIT).toBe(identityOf(old));
  await addPhoto(eve, "later.jpg");
  await addPhoto(old, "old.jpg");
  const all = ["ada.jpg", "ben.jpg", "eve.jpg", "later.jpg", "old.jpg"];
  await expectPhotos([old, ben, eve], all);
}, 60_000);

it("does not take whom a new phone let in to a drive of its choice after a no", async () => {
  const { hub, ada, fresh, ben } = await lostPhone();
  let eve = await letIn(fresh, { hub, name: "Eve" });
  await stop(eve);
  eve = await startAgain({
    ...eve,
    deps: { ...eve.deps, isFriend: (identity) => identity === identityOf(ada) },
  });
  await expect.poll(() => savedAlbum(eve)?.adminWords?.length, WAIT).toBe(1);
  await stop(eve);
  const { fs, storageDir } = eve.deps;
  const saved: { folders: { shareKey: string; adminWords: Pick<AdminWord, "signed">[] }[] } =
    JSON.parse(savedText(eve));
  const [album] = saved.folders;
  const said: AdminDriveText | undefined = JSON.parse(album?.adminWords[0]?.signed.text ?? "null");
  if (!album || !said) throw new Error("no word of the new phone");
  // The new phone says that it took the lists over from Ben's drive.
  const [error, word] = await writeAdminDrive(
    (text: Uint8Array) => fresh.deps.drives.signAsIdentity(text),
    {
      ...said,
      from: albumOf(ben).driveKey,
    },
  );
  if (error) throw error;
  album.adminWords = [word];
  fs.writeFileSync(join(storageDir, "justus.json"), JSON.stringify(saved));
  eve = await startAgain(eve);

  const old = await startAgain(ada);
  await answer(old, { isMine: false });
  await expect.poll(() => savedAlbum(ben)?.invite?.owner, WAIT).toBe(identityOf(old));
  // The old phone lets her in, and she hears of the no from it.
  const { id, shareKey } = albumOf(old);
  await joinAsMember(old.store, id, eve.store, shareKey);
  await expect.poll(() => phonesHeardOf(eve)[0]?.answers?.length, WAIT).toBe(1);
  await settle();
  expect(albumOf(eve).adminChain ?? []).not.toContain(albumOf(ben).driveKey);
}, 60_000);

describe("the old phone, found again", () => {
  it("still gives the others its photos and the people it let in, and gets nothing more", async () => {
    const lost = await lostPhone();
    const { hub, ada, mac } = lost;
    // They know whose the old drive is only from what they saved.
    const fresh = await startAgain(lost.fresh);
    const ben = await startAgain(lost.ben);
    const old = await startAgain(ada);
    await addPhoto(old, "late.jpg");
    const fay = await letIn(old, { hub, name: "Fay" });
    await answer(old, { isMine: true });
    await expectPhotos([fresh, ben, mac, fay], ["ada.jpg", "ben.jpg", "late.jpg"]);
    for (const device of [fresh, ben, fay]) {
      await expect.poll(() => peopleOn(device), WAIT).toEqual(["Ben", "Fay", "Fresh"]);
    }
    const before = await photosOn(old);
    await addPhoto(fresh, "new.jpg");
    await addPhoto(ben, "more.jpg");
    const all = ["ada.jpg", "ben.jpg", "late.jpg", "more.jpg", "new.jpg"];
    await expectPhotos([fresh, ben, mac, fay], all);
    await settle();
    expect(await photosOn(old)).toEqual(before);
  }, 60_000);

  it("cuts the new phone and the computer that named it off with a no, both ways", async () => {
    const { ada, fresh, ben, mac } = await lostPhone();
    await addPhoto(fresh, "new.jpg");
    await expectPhotos([ben, mac], ["ada.jpg", "ben.jpg", "new.jpg"]);
    const old = await startAgain(ada);
    await answer(old, { isMine: false });
    await expect.poll(() => savedAlbum(ben)?.invite?.owner, WAIT).toBe(identityOf(old));
    await expect.poll(() => savedAlbum(fresh)?.role, WAIT).not.toBe("creator");
    await addPhoto(ben, "more.jpg");
    await addPhoto(old, "old.jpg");
    await expectPhotos([old, ben], ["ada.jpg", "ben.jpg", "more.jpg", "old.jpg"]);
    await settle();
    for (const device of [fresh, mac]) {
      expect(await photosOn(device)).not.toContain("more.jpg");
      expect(await photosOn(device)).not.toContain("old.jpg");
    }
  }, 60_000);
});

it("says until the Admin decides that no computer takes requests on the new phone", async () => {
  const { fresh, ben } = await lostPhone();
  expect(await hasNoHelper(fresh)).toBe(true);
  expect(await hasNoHelper(ben)).toBe(false);
  let again = await startAgain(fresh);
  expect(await hasNoHelper(again)).toBe(true);
  await again.store.setHelper({ identity: identityOf(ben) });
  expect(await hasNoHelper(again)).toBe(false);
  await again.store.setHelper({ identity: null });
  again = await startAgain(again);
  expect(await hasNoHelper(again)).toBe(false);
}, 60_000);

it("is a Viewer after a start that cannot read the lists", async () => {
  const { fresh, ben } = await lostPhone();
  await fresh.store.makeViewer(albumOf(fresh).id, albumOf(ben).driveKey);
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

interface Broken {
  /** What the new phone cannot do now. */
  at?: "list" | "sign" | "save" | "later";
  /** Whether it tried. */
  isMet: boolean;
}

/** Makes one step of the takeover fail while `broken` says so. */
function breaking(broken: Broken) {
  return ({ drives, fs }: FakeStoreDeps): void => {
    const openOwn = drives.openOwn.bind(drives);
    drives.openOwn = async (...args: Parameters<DriveStore["openOwn"]>) => {
      const drive = await openOwn(...args);
      const put = drive.put.bind(drive);
      drive.put = (...asked: Parameters<Drive["put"]>) => {
        const isBroken = broken.at === "list" && asked[0] === "/members.json";
        if (!isBroken) return put(...asked);
        broken.isMet = true;
        return Promise.reject(new Error("no room for the list"));
      };
      return drive;
    };
    const sign = drives.signAsIdentity.bind(drives);
    drives.signAsIdentity = async (message: Uint8Array) => {
      const isWord = Buffer.from(message).toString("utf8").startsWith("justus-admin-drive/");
      if (broken.at !== "sign" || !isWord) return sign(message);
      broken.isMet = true;
      return [new Error("cannot sign now"), null];
    };
    const write = fs.writeFileSync.bind(fs);
    fs.writeFileSync = (...asked: Parameters<typeof write>) => {
      const [file, text] = asked;
      const isTakeover = file.includes("justus.json") && String(text).includes('"takeovers":[{');
      if (!isTakeover || broken.at === undefined) return write(...asked);
      if (broken.at === "save" || (broken.at === "later" && broken.isMet)) {
        broken.isMet = true;
        throw new Error("no room for the file");
      }
      broken.isMet = true;
      write(...asked);
    };
  };
}

describe("a takeover that stops halfway", () => {
  it.each(["list", "sign", "save"] as const)(
    "is done again without bringing anybody back, stopped at: %s",
    async (at) => {
      const broken: Broken = { at, isMet: false };
      const lost = await lostPhone({ isLed: false, limitFresh: breaking(broken) });
      const { hub, ada, ben } = lost;
      await expect.poll(() => broken.isMet, WAIT).toBe(true);
      await settle();
      const { id } = albumOf(lost.fresh);
      const bens = albumOf(ben).driveKey;
      const [refused] = await lost.fresh.store.removeMember(id, bens);
      const [owner, old] = [albumOf(ben).invite?.owner, identityOf(ada)];
      await stop(lost.fresh);
      broken.at = undefined;
      const fresh = await startAgain(lost.fresh);
      await expect.poll(() => savedAlbum(fresh)?.role, WAIT).toBe("creator");
      const isBenIn = (await peopleOn(fresh)).includes("Ben");
      // Whatever it said yes to has to hold.
      expect({ isBenIn, owner }).toEqual({ isBenIn: refused !== null, owner: old });

      expect((await fresh.store.removeMember(id, bens))[0]).toBeNull();
      await letIn(fresh, { hub, name: "Eve" });
      const again = await startAgain(fresh);
      await settle();
      const people = await peopleOn(again);
      expect(people).toContain("Eve");
      expect(people).not.toContain("Ben");
    },
    120_000,
  );

  it("goes on by itself once the disk takes it", async () => {
    const broken: Broken = { at: "save", isMet: false };
    const { fresh, ben } = await lostPhone({ isLed: false, limitFresh: breaking(broken) });
    await expect.poll(() => broken.isMet, WAIT).toBe(true);
    await settle();
    expect(albumOf(fresh).role).not.toBe("creator");
    broken.at = undefined;
    await expect.poll(() => savedAlbum(fresh)?.role, WAIT).toBe("creator");
    await expect.poll(() => savedAlbum(ben)?.invite?.owner, WAIT).toBe(identityOf(fresh));
    await expectPhotos([fresh, ben], ["ada.jpg", "ben.jpg"]);
  }, 90_000);

  it("keeps somebody out who was removed when nothing after the takeover was saved", async () => {
    const broken: Broken = { at: "later", isMet: false };
    const lost = await lostPhone({ isLed: false, limitFresh: breaking(broken) });
    await expect.poll(() => savedAlbum(lost.fresh)?.role, WAIT).toBe("creator");
    await settle();
    const { id } = albumOf(lost.fresh);
    const [refused] = await lost.fresh.store.removeMember(id, albumOf(lost.ben).driveKey);
    expect(refused).toBeNull();
    await stop(lost.fresh);
    broken.at = undefined;
    const fresh = await startAgain(lost.fresh);
    await settle();
    expect(albumOf(fresh).role).toBe("creator");
    expect(await peopleOn(fresh)).not.toContain("Ben");
  }, 90_000);
});
