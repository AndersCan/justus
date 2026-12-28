/** The Admin's lost phone starts again, and acts before it knows that a new one took its place. On fake devices. */
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { fakeStoreDeps } from "../fakes/fake-store-deps.ts";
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

async function handOver(old: Device, options: { to: Device; at: number }): Promise<void> {
  const { to, at } = options;
  const [admins, theirs] = await Promise.all([ownAlbumDrive(old), ownAlbumDrive(to)]);
  for (const path of ["/folder.json", "/members.json"]) {
    await theirs.put(path, Buffer.from((await admins.readSmall(path, 100_000)) ?? "{}"));
  }
  const next = { key: theirs.key, identity: identityOf(to), name: "Ben" };
  await write(old, { path: "/admin.json", value: { next, at } });
}

/** A note from the lost phone that was on its way when it was lost has this date. */
const LONG_AGO = 1;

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
    await actAlone(scene, deleteAlbum);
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

  it("goes when it did that before it was replaced", async () => {
    const scene = await lostPhone();
    const old = await startAgain(scene.ada);
    await write(old, { path: "/deleted.json", value: { adminName: "Ada", at: LONG_AGO } });
    await expect.poll(() => savedAlbum(scene.ben), WAIT).toBeUndefined();
  }, 60_000);
});

describe("a photo the lost phone deletes for everybody", () => {
  async function photoOfBen(scene: LostPhone) {
    const { ben } = scene;
    const photo = (await ben.store.list({ all: true })).find(({ name }) => name === "ben.jpg");
    const key = `${albumOf(ben).driveKey}:${photo?.id}`;
    return (removedAt: number) => {
      const entry = { memberKey: albumOf(ben).driveKey, removedAt };
      return { path: "/removed.json", value: { removed: { [key]: entry } } };
    };
  }

  it("stays while the new phone is followed, and goes after a no", async () => {
    const scene = await lostPhone();
    const { fresh, ben, mac } = scene;
    const removed = await photoOfBen(scene);
    const old = await actAlone(scene, (device) => write(device, removed(Date.now())));
    await settle();
    for (const device of [fresh, ben, mac]) expect(await photosOn(device)).toEqual(BOTH);
    await saysNo(old, { ben });
    await expectPhotos([ben], ["ada.jpg"]);
  }, 60_000);

  it("stays when it does that after its yes, and goes when it did that before", async () => {
    const scene = await lostPhone();
    const { fresh, ben } = scene;
    const removed = await photoOfBen(scene);
    const old = await saysYes(scene);
    await write(old, removed(Date.now()));
    await settle();
    expect(await photosOn(ben)).toEqual(BOTH);
    await write(old, removed(LONG_AGO));
    await expectPhotos([fresh, ben], ["ada.jpg"]);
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

  it("is out when that was just before it was lost, and whom it let in then is in", async () => {
    const hub = createFakeHub();
    const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
    expect((await ada.store.createFolder("Shared"))[0]).toBeNull();
    const ben = await letIn(ada, { hub, name: "Ben" });
    const cy = await letIn(ada, { hub, name: "Cy" });
    await addPhoto(ada, "ada.jpg");
    const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
    await addComputer(ada, { computer: mac });
    await expect.poll(() => peopleOn(mac), WAIT).toContain("Cy");
    await stop(mac);
    setFakeNodeConnected({ hub, node: mac.deps.node, connected: false });
    await removes(cy)(ada);
    const dan = await letIn(ada, { hub, name: "Dan" });
    await expect.poll(() => peopleOn(ben), WAIT).toEqual(["Ada", "Ben", "Dan"]);
    for (const device of [ada, ben, cy, dan]) {
      await stop(device);
      setFakeNodeConnected({ hub, node: device.deps.node, connected: false });
    }

    // The computer at home knows nothing of that, and nobody else is there for a day.
    const home = await startAgain(mac);
    setFakeNodeConnected({ hub, node: home.deps.node, connected: true });
    const early = await start(fakeStoreDeps({ hub, deviceName: "Fresh" }));
    await bring(early, { computer: home });
    await expect.poll(() => savedAlbum(early)?.shareKey, WAIT).toBe(albumOf(ben).shareKey);
    const fresh = await startNextDay(early);
    await startNextDay(home);
    await expect.poll(() => isLedByLostPhone(fresh), WAIT).toBe(true);
    expect(await peopleOn(fresh)).toEqual(["Ben", "Cy", "Fresh"]);

    const back = await startAgain(ben);
    setFakeNodeConnected({ hub, node: back.deps.node, connected: true });
    await expect.poll(() => phonesHeardOf(back).length, WAIT).toBe(1);
    const now = await startNextDay(back);
    await expect.poll(() => peopleOn(fresh), WAIT).toEqual(["Ben", "Dan", "Fresh"]);
    await expect.poll(() => peopleOn(now), WAIT).toEqual(["Ada", "Ben", "Dan"]);
    // Cy gets nothing more from them.
    const gone = await startAgain(cy);
    setFakeNodeConnected({ hub, node: gone.deps.node, connected: true });
    await addPhoto(now, "more.jpg");
    await expectPhotos([fresh], ["ada.jpg", "more.jpg"]);
    await settle();
    expect(await photosOn(gone)).not.toContain("more.jpg");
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
    const old = await actAlone(scene, (device) => handOver(device, { to: ben, at: Date.now() }));
    expect(await leaders(scene)).toEqual([identityOf(ada), identityOf(ada)]);
    expect(savedAlbum(cy)?.invite?.owner).toBe(identityOf(ada));
    await saysNo(old, { ben: cy });
    await expect.poll(() => savedAlbum(cy)?.invite?.owner, WAIT).toBe(identityOf(ben));
  }, 60_000);

  it("does not when that was after its yes, and does when it was before it was lost", async () => {
    const scene = await lostPhone();
    const { ada, ben } = scene;
    const old = await saysYes(scene);
    await handOver(old, { to: ben, at: Date.now() });
    expect(await leaders(scene)).toEqual([identityOf(ada), identityOf(ada)]);
    await handOver(old, { to: ben, at: LONG_AGO });
    expect(await leaders(scene)).toEqual([identityOf(ben), identityOf(ben)]);
  }, 60_000);
});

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
