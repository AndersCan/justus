/** The Admin's lost phone starts again, and acts before it knows that a new one took its place. On fake devices. */
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { FakeLoopbackServer, fakeStoreDeps, joinAsMember } from "../fakes/fake-store-deps.ts";
import { createFakeHub, setFakeNodeConnected } from "../fakes/fake-world.ts";
import {
  addComputer,
  addPhoto,
  albumOf,
  answer,
  bring,
  closeDevices,
  type Device,
  expectPhotos,
  identityOf,
  isLedByLostPhone,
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
  startNextDay,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

const BOTH = ["ada.jpg", "ben.jpg"];

/** The old phone, which does nothing but what `act` does before it meets anybody. */
async function actAlone(scene: LostPhone, act: (old: Device) => Promise<unknown>): Promise<Device> {
  const { hub, ada } = scene;
  const old = await startAgain(ada, {
    limit: ({ node }) => setFakeNodeConnected({ hub, node, connected: false }),
  });
  await act(old);
  setFakeNodeConnected({ hub, node: old.deps.node, connected: true });
  return old;
}

async function deleteAlbum(old: Device): Promise<void> {
  expect((await old.store.deleteAlbum(albumOf(old).id))[0]).toBeNull();
}

/** With a clock three hours behind, as nobody can tell from what a lost phone writes when it did. */
async function deleteAlbumLongAgo(old: Device): Promise<void> {
  const { now } = Date;
  Date.now = () => now() - 3 * 60 * 60_000;
  try {
    await deleteAlbum(old);
  } finally {
    Date.now = now;
  }
}

function removes(person: Device): (old: Device) => Promise<void> {
  const { driveKey } = albumOf(person);
  return async (old) => {
    expect((await old.store.removeMember(albumOf(old).id, driveKey))[0]).toBeNull();
  };
}

interface FileOptions {
  path: string;
  value: object;
}

/** As a changed app writes it, or one that was off for long. */
async function write(old: Device, options: FileOptions): Promise<void> {
  const drive = await ownAlbumDrive(old);
  await drive.put(options.path, Buffer.from(JSON.stringify({ version: 1, ...options.value })));
}

async function handOver(old: Device, options: { to: Device }): Promise<void> {
  const { to } = options;
  const [admins, theirs] = await Promise.all([ownAlbumDrive(old), ownAlbumDrive(to)]);
  for (const path of ["/folder.json", "/members.json"]) {
    await theirs.put(path, Buffer.from((await admins.readSmall(path, 100_000)) ?? "{}"));
  }
  const next = { key: theirs.key, identity: identityOf(to), name: "Ben" };
  await write(old, { path: "/admin.json", value: { next, at: 1 } });
}

async function saysYes(scene: LostPhone): Promise<Device> {
  const old = await startAgain(scene.ada);
  await answer(old, { isMine: true });
  await expect.poll(() => phonesHeardOf(scene.ben)[0]?.answers?.length, WAIT).toBe(1);
  return old;
}

/** `ben`, or whoever else has to hear it. */
async function saysNo(old: Device, options: { ben: Device }): Promise<void> {
  await answer(old, { isMine: false });
  await expect.poll(() => phonesHeardOf(options.ben)[0]?.answers?.length, WAIT).toBe(1);
}

function roleOf(device: Device): string | undefined {
  return savedAlbum(device)?.role;
}

/** So that the device has the photo itself, and not only its place in the album. */
async function openPhoto({ deps }: Device, url: string): Promise<void> {
  if (!(deps.server instanceof FakeLoopbackServer)) throw new Error("no server to ask");
  await deps.server.getForTest(new URL(url).pathname);
}

/** With Cy in the album too. */
async function withCy() {
  let cy: Device | undefined;
  const scene = await lostPhone({
    async beforeLost(ada, { hub }) {
      cy = await letIn(ada, { hub, name: "Cy" });
      await expect.poll(() => cy && photosOn(cy), WAIT).toEqual(BOTH);
    },
  });
  if (!cy) throw new Error("no Cy");
  const theirs = cy;
  await expect.poll(() => phonesHeardOf(theirs).length, WAIT).toBe(1);
  return { ...scene, cy: await startNextDay(theirs) };
}

describe("an album the lost phone deletes", () => {
  it("stays with everybody, with its photos, while the new phone is followed", async () => {
    const scene = await lostPhone();
    const { fresh, ben, mac } = scene;
    await actAlone(scene, deleteAlbumLongAgo);
    await settle();
    for (const device of [fresh, ben, mac]) expect(await photosOn(device)).toEqual(BOTH);
    expect(roleOf(ben)).toBe("member");
    await addPhoto(ben, "more.jpg");
    await expectPhotos([fresh, ben, mac], [...BOTH, "more.jpg"]);
    // Also after a start.
    const again = await startAgain(ben);
    await settle();
    expect(await photosOn(again)).toEqual([...BOTH, "more.jpg"]);
    expect(roleOf(again)).toBe("member");
    expect(await peopleOn(again)).toEqual(["Ada", "Ben"]);
  }, 60_000);

  it("stays when it does that after its yes", async () => {
    const scene = await lostPhone();
    const old = await saysYes(scene);
    await write(old, { path: "/deleted.json", value: { adminName: "Ada", at: Date.now() } });
    await settle();
    for (const device of [scene.fresh, scene.ben, scene.mac]) {
      expect(await photosOn(device)).toEqual(BOTH);
    }
  }, 60_000);

  it("goes after its no", async () => {
    const scene = await lostPhone();
    const { ben } = scene;
    const old = await actAlone(scene, deleteAlbum);
    await settle();
    expect(await photosOn(ben)).toEqual(BOTH);
    await saysNo(old, { ben });
    await expect.poll(() => savedAlbum(ben), WAIT).toBeUndefined();
  }, 60_000);

  it("stays with somebody who starts only then, a day after they heard of the new phone", async () => {
    const scene = await lostPhone({ benIsOff: true });
    const { fresh, ben, mac } = scene;
    await actAlone(scene, deleteAlbumLongAgo);
    await settle();
    const back = await startNextDay(ben);
    setFakeNodeConnected({ hub: scene.hub, node: back.deps.node, connected: true });
    await settle();
    for (const device of [fresh, back, mac]) expect(await photosOn(device)).toEqual(BOTH);
    expect(roleOf(back)).toBe("member");
  }, 60_000);
});

describe("a photo the lost phone deletes for everybody", () => {
  async function photoOfBen(scene: LostPhone) {
    const { ben } = scene;
    const photo = (await ben.store.list({ all: true })).find(({ name }) => name === "ben.jpg");
    const key = `${albumOf(ben).driveKey}:${photo?.id}`;
    const entry = { memberKey: albumOf(ben).driveKey, removedAt: 1 };
    return { path: "/removed.json", value: { removed: { [key]: entry } } };
  }

  it("stays while the new phone is followed, and goes after a no", async () => {
    const scene = await lostPhone();
    const { fresh, ben, mac } = scene;
    const removed = await photoOfBen(scene);
    const old = await actAlone(scene, async (device) => {
      await write(device, removed);
      const own = (await device.store.list({ all: true })).find(({ name }) => name === "ada.jpg");
      expect((await device.store.remove(own?.id ?? ""))[0]).toBeNull();
    });
    await settle();
    for (const device of [fresh, ben, mac]) expect(await photosOn(device)).toEqual(BOTH);
    await saysNo(old, { ben });
    await expectPhotos([ben], []);
  }, 60_000);

  it("stays when it does that after its yes", async () => {
    const scene = await lostPhone();
    const { fresh, ben } = scene;
    const removed = await photoOfBen(scene);
    const old = await saysYes(scene);
    await write(old, removed);
    await settle();
    for (const device of [fresh, ben]) expect(await photosOn(device)).toEqual(BOTH);
  }, 60_000);
});

describe("somebody the lost phone removes", () => {
  it("stays while the new phone is followed, and is out after a no", async () => {
    const scene = await withCy();
    const { fresh, ben, mac, cy } = scene;
    const old = await actAlone(scene, removes(ben));
    await settle();
    expect(roleOf(ben)).toBe("member");
    for (const device of [fresh, cy]) expect(await peopleOn(device)).toContain("Ben");
    await addPhoto(cy, "more.jpg");
    await addPhoto(ben, "new.jpg");
    await expectPhotos([fresh, ben, mac, cy], [...BOTH, "new.jpg", "more.jpg"]);
    // Nobody tells Ben of the no: he is out for those who could.
    await saysNo(old, { ben: cy });
    await expect.poll(() => peopleOn(cy), WAIT).toEqual(["Ada", "Cy"]);
    await addPhoto(cy, "cy.jpg");
    await expect.poll(() => photosOn(old), WAIT).toContain("cy.jpg");
    await settle();
    expect(await photosOn(ben)).not.toContain("cy.jpg");
  }, 90_000);

  /** Ada takes Cy out and lets Dan in just before she loses her phone. Only Ben heard of it, not her computer. */
  async function lostRightAfter() {
    const hub = createFakeHub({ keepsOlderVersions: true });
    const off = async (device: Device) => {
      await stop(device);
      setFakeNodeConnected({ hub, node: device.deps.node, connected: false });
    };
    const back = async (device: Device) => {
      const again = await startAgain(device);
      setFakeNodeConnected({ hub, node: again.deps.node, connected: true });
      return again;
    };
    const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
    expect((await ada.store.createFolder("Shared"))[0]).toBeNull();
    const ben = await letIn(ada, { hub, name: "Ben" });
    const cy = await letIn(ada, { hub, name: "Cy" });
    await addPhoto(ada, "ada.jpg");
    const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
    await addComputer(ada, { computer: mac });
    await expect.poll(() => peopleOn(mac), WAIT).toContain("Cy");
    await off(mac);
    await removes(cy)(ada);
    const dan = await letIn(ada, { hub, name: "Dan" });
    await expect.poll(() => peopleOn(ben), WAIT).toEqual(["Ada", "Ben", "Dan"]);
    await expect.poll(() => photosOn(dan), WAIT).toEqual(["ada.jpg"]);
    for (const device of [ada, ben, cy, dan]) await off(device);

    // The computer at home knows nothing of that, and nobody else is there for a day.
    const home = await back(mac);
    const early = await start(fakeStoreDeps({ hub, deviceName: "Fresh" }));
    await bring(early, { computer: home });
    await expect.poll(() => savedAlbum(early)?.shareKey, WAIT).toBe(albumOf(ben).shareKey);
    const fresh = await startNextDay(early);
    await startNextDay(home);
    await expect.poll(() => isLedByLostPhone(fresh), WAIT).toBe(true);
    const heard = await back(ben);
    await expect.poll(() => phonesHeardOf(heard).length, WAIT).toBe(1);
    return { fresh, ben: await startNextDay(heard), cy: await back(cy), dan: await back(dan) };
  }

  it("is out when that was just before it was lost", async () => {
    const { fresh, ben, cy } = await lostRightAfter();
    await expect.poll(() => savedText(fresh), WAIT).toContain('"state":"out"');
    expect(await peopleOn(ben)).toEqual(["Ada", "Ben", "Dan"]);
    await addPhoto(ben, "more.jpg");
    await expectPhotos([fresh], ["ada.jpg", "more.jpg"]);
    await settle();
    expect(await photosOn(cy)).not.toContain("more.jpg");
  }, 90_000);

  it("somebody it let in just before that keeps the album, and takes their photos to a new one", async () => {
    const { fresh, ben, dan } = await lostRightAfter();
    const { id } = albumOf(dan);
    const files = ["dan.jpg", "dan-small.jpg"].map((name) => join(dan.deps.cacheDir, name));
    const [file = "", thumb = ""] = files;
    for (const [at, path] of files.entries()) {
      dan.deps.fs.writeFileSync(path, Buffer.from([0xff, 0xd8, 0xff, 0xe0, at]));
    }
    const [failed, photo] = await dan.store.add(file, "dan.jpg", id, { thumb });
    if (failed) throw failed;
    await settle();
    // Nobody the new phone hears tells it of Dan.
    expect(await photosOn(fresh)).toEqual(["ada.jpg"]);
    expect(await photosOn(dan)).toEqual(["ada.jpg", "dan.jpg"]);

    const [error, made] = await fresh.store.createFolder("Again");
    if (error) throw error;
    await joinAsMember(fresh.store, made.folder.id, dan.store, made.folder.shareKey);
    const { folders } = await dan.store.folders();
    const again = folders.find(({ shareKey }) => shareKey === made.folder.shareKey);
    const albums = { fromFolderId: id, toFolderId: again?.id ?? "" };
    expect((await dan.store.copyTo(photo.id, albums))[0]).toBeNull();
    await expectPhotos([fresh], ["ada.jpg", "dan.jpg"]);
    expect(savedAlbum(dan)?.role).toBe("member");
  }, 90_000);

  it("is out when somebody who does not follow yet hands that on, keeps the photos, and can come back after a no", async () => {
    let dan: Device | undefined;
    const scene = await lostPhone({
      async beforeLost(ada, { hub }) {
        dan = await letIn(ada, { hub, name: "Dan" });
        await expect.poll(() => dan && photosOn(dan), WAIT).toEqual(BOTH);
        await stop(dan);
        setFakeNodeConnected({ hub, node: dan.deps.node, connected: false });
      },
    });
    if (!dan) throw new Error("no Dan");
    const { hub, fresh, ben, mac } = scene;
    for (const { url } of await ben.store.list({ all: true })) await openPhoto(ben, url);
    const followers = [fresh, ben, mac];
    const connect = (devices: Device[], connected: boolean) => {
      for (const { deps } of devices) setFakeNodeConnected({ hub, node: deps.node, connected });
    };
    connect(followers, false);
    const late = await startAgain(dan);
    connect([late], true);
    const old = await startAgain(scene.ada);
    connect([old], true);
    await settle();
    await removes(ben)(old);
    await expect.poll(() => savedText(late), WAIT).toContain('"state":"out"');
    connect([old], false);
    connect(followers, true);
    await expect.poll(() => phonesHeardOf(late).length, WAIT).toBe(1);
    const follower = await startNextDay(late);
    await expect.poll(() => roleOf(ben), WAIT).toBe("reader");
    await expectPhotos([ben, fresh], BOTH);

    connect([old], true);
    await saysNo(old, { ben: follower });
    await joinAsMember(old.store, albumOf(old).id, ben.store, albumOf(old).shareKey);
    await expect.poll(() => roleOf(ben), WAIT).toBe("member");
    await addPhoto(old, "after.jpg");
    await expectPhotos([ben], [...BOTH, "after.jpg"]);
  }, 90_000);

  it("stays when it does that after its yes", async () => {
    const scene = await withCy();
    const { fresh, ben, cy } = scene;
    const old = await saysYes(scene);
    const lists = await ownAlbumDrive(old);
    const { members } = JSON.parse((await lists.readSmall("/members.json", 100_000)) ?? "{}");
    const { driveKey } = albumOf(ben);
    const { [driveKey]: _ben, ...others } = members;
    await write(old, { path: "/members.json", value: { members: others } });
    const people = [{ key: driveKey, identity: identityOf(ben) }];
    await write(old, { path: "/removed-people.json", value: { keys: [driveKey], people } });
    await settle();
    expect(roleOf(ben)).toBe("member");
    for (const device of [fresh, cy]) expect(await peopleOn(device)).toContain("Ben");
  }, 60_000);
});

describe("somebody the lost phone hands the album to", () => {
  async function leaders(scene: LostPhone): Promise<(string | undefined)[]> {
    await settle();
    return [scene.fresh, scene.mac].map((device) => savedAlbum(device)?.invite?.owner);
  }

  it("does not lead it while the new phone is followed, and does after a no", async () => {
    const scene = await withCy();
    const { ada, ben, cy } = scene;
    const old = await actAlone(scene, (device) => handOver(device, { to: ben }));
    expect(await leaders(scene)).toEqual([identityOf(ada), identityOf(ada)]);
    expect(savedAlbum(cy)?.invite?.owner).toBe(identityOf(ada));
    await saysNo(old, { ben: cy });
    await expect.poll(() => savedAlbum(cy)?.invite?.owner, WAIT).toBe(identityOf(ben));
  }, 60_000);

  it("does not when that was after its yes", async () => {
    const scene = await lostPhone();
    const { ada, ben } = scene;
    const old = await saysYes(scene);
    await handOver(old, { to: ben });
    expect(await leaders(scene)).toEqual([identityOf(ada), identityOf(ada)]);
  }, 60_000);
});

it("the album keeps its name when the lost phone gives it another", async () => {
  const scene = await lostPhone();
  await actAlone(scene, async (old) => {
    const text = await (await ownAlbumDrive(old)).readSmall("/folder.json", 100_000);
    await write(old, {
      path: "/folder.json",
      value: { ...JSON.parse(text ?? "{}"), name: "Mine" },
    });
  });
  await settle();
  for (const { store } of [scene.fresh, scene.ben]) {
    expect((await store.folders()).folders[0]?.name).toBe("Shared");
  }
}, 60_000);

/** What the device keeps as somebody's helper. */
function helpingOn({ deps }: Device): string {
  const path = join(deps.storageDir, "helping.json");
  return deps.fs.existsSync(path) ? String(deps.fs.readFileSync(path, "utf8")) : "";
}

it("the lost phone's helper takes no requests until its no", async () => {
  let cy: Device | undefined;
  let link = { code: "", owner: "" };
  const scene = await lostPhone({
    async beforeLost(ada, { hub }) {
      cy = await letIn(ada, { hub, name: "Cy" });
      expect((await ada.store.setHelper({ identity: identityOf(cy) }))[0]).toBeNull();
      const helper = async () => (await ada.store.folders()).folders[0]?.helper?.state;
      await expect.poll(helper, WAIT).toBe("ready");
      const { folders } = await ada.store.folders();
      link = { code: folders[0]?.invite?.code ?? "", owner: identityOf(ada) };
    },
  });
  if (!cy) throw new Error("no Cy");
  const early = cy;
  /** Somebody asks through the link while the Admin is away, and goes off. */
  async function ask(name: string): Promise<string> {
    const asker = await start(fakeStoreDeps({ hub: scene.hub, deviceName: name }));
    expect((await asker.store.ask(link))[0]).toBeNull();
    return identityOf(asker);
  }
  const zoe = await ask("Zoe");
  await expect.poll(() => helpingOn(early), WAIT).toContain(zoe);
  await expect.poll(() => phonesHeardOf(early).length, WAIT).toBe(1);

  const helper = await startNextDay(early);
  await expect.poll(() => helpingOn(helper), WAIT).not.toContain(zoe);
  const yan = await ask("Yan");
  await settle();
  expect(helpingOn(helper)).not.toContain(yan);

  const old = await startAgain(scene.ada);
  await saysNo(old, { ben: helper });
  await stop(old);
  const xia = await ask("Xia");
  await expect.poll(() => helpingOn(helper), WAIT).toContain(xia);
}, 90_000);
