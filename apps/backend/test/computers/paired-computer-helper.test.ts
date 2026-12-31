/** The Admin's own computer, added with its code, as the helper (ADR 0009 rule 10), on fake devices. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { PhotoError } from "../../src/photo-error.ts";
import { fakeStoreDeps, joinAsMember } from "../fakes/fake-store-deps.ts";
import { createFakeHub, type FakeHub, setFakeNodeConnected } from "../fakes/fake-world.ts";
import {
  addComputer,
  addPhoto,
  albumOf,
  closeDevices,
  type Device,
  identityOf,
  letIn,
  photosOn,
  settle,
  start,
  startAgain,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

/** What the device keeps as somebody's helper. */
function helpingOn({ deps }: Device): string {
  const path = join(deps.storageDir, "helping.json");
  return deps.fs.existsSync(path) ? String(deps.fs.readFileSync(path, "utf8")) : "";
}

async function helperOn({ store }: Device) {
  const { folders } = await store.folders();
  return folders[0]?.helper;
}

async function requestsOn({ store }: Device) {
  const { requests } = await store.requests();
  return requests;
}

interface OnHubOptions {
  hub: FakeHub;
}

/** The fakes do not look again at who gets what when a connection opens anew. */
function photosSentTo(device: Device, { hub }: OnHubOptions): Promise<string[]> {
  setFakeNodeConnected({ hub, node: device.deps.node, connected: true });
  return photosOn(device);
}

interface PairedOptions {
  joinsFirst?: boolean;
}

/** Ada is the Admin of an album, and Mac her computer, which has it. */
async function pairedComputer({ joinsFirst = false }: PairedOptions = {}) {
  const hub = createFakeHub();
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
  const [failed] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  const { id, shareKey } = albumOf(ada);
  const memberKey = joinsFirst ? await joinAsMember(ada.store, id, mac.store, shareKey) : "";
  await addPhoto(ada, "ada.jpg");
  await addComputer(ada, { computer: mac });
  await expect.poll(() => photosSentTo(mac, { hub }), WAIT).toEqual(["ada.jpg"]);
  const { folders } = await ada.store.folders();
  const link = { code: folders[0]?.invite?.code ?? "", owner: identityOf(ada) };
  return { hub, ada, mac, id, link, memberKey };
}

type Paired = Awaited<ReturnType<typeof pairedComputer>>;

async function pickMac({ ada, mac }: Pick<Paired, "ada" | "mac">): Promise<void> {
  expect(await ada.store.setHelper({ identity: identityOf(mac) })).toEqual([null, { ok: true }]);
  await expect.poll(async () => (await helperOn(ada))?.state, WAIT).toBe("ready");
}

/** Zoe asks through Mac while Ada's phone is off, and goes off. */
async function askedThroughMac({ hub, ada, mac, link }: Paired): Promise<Device> {
  await stop(ada);
  const zoe = await start(fakeStoreDeps({ hub, deviceName: "Zoe" }));
  expect((await zoe.store.ask(link))[0]).toBeNull();
  await expect.poll(() => helpingOn(mac), WAIT).toContain(identityOf(zoe));
  await stop(zoe);
  return zoe;
}

async function shutOutMac({ ada, mac }: Pick<Paired, "ada" | "mac">): Promise<void> {
  const computers = await ada.store.computers();
  expect(await computers.shutOut({ identity: identityOf(mac) })).toBeUndefined();
}

it.each([
  { joinsFirst: false, name: "Computer" },
  { joinsFirst: true, name: "Mac" },
])(
  "lets the Admin pick their own computer (joined the album first: $joinsFirst)",
  async ({ joinsFirst, name }) => {
    const { ada, mac } = await pairedComputer({ joinsFirst });
    await pickMac({ ada, mac });
    expect(helpingOn(mac)).toContain(identityOf(ada));
    expect(await helperOn(ada)).toMatchObject({ identity: identityOf(mac), name });
  },
  60_000,
);

it("lets somebody in through the Admin's own computer who is never on together with the Admin", async () => {
  const scene = await pairedComputer();
  const { hub, mac, id } = scene;
  await pickMac(scene);
  const zoe = await askedThroughMac(scene);
  const did = await mac.store.activityLog();
  expect(did?.days).toMatchObject([{ asked: [identityOf(zoe)] }]);
  expect(did?.latest[0]).toMatchObject({ kind: "asked", album: albumOf(mac).id, name: "Zoe" });

  const ada = await startAgain(scene.ada);
  await expect.poll(async () => (await requestsOn(ada)).length, WAIT).toBe(1);
  const [request] = await requestsOn(ada);
  expect(request).toMatchObject({ requesterName: "Zoe", requesterIdentity: identityOf(zoe) });
  const answered = await ada.store.respond(id, request?.requesterKey ?? "", true, "member");
  expect(answered).toEqual([null, { ok: true }]);
  await expect.poll(async () => (await helperOn(ada))?.answersOnTheWay, WAIT).toBe(0);
  await stop(ada);

  const zoeAgain = await startAgain(zoe);
  await expect.poll(() => photosSentTo(zoeAgain, { hub }), WAIT).toEqual(["ada.jpg"]);
  expect(helpingOn(mac)).toContain(identityOf(ada));
}, 90_000);

it.each([{ joinsFirst: false }, { joinsFirst: true }])(
  "ends the help of a computer that was shut out, at once and after a restart (joined the album first: $joinsFirst)",
  async ({ joinsFirst }) => {
    const scene = await pairedComputer({ joinsFirst });
    const { ada, mac } = scene;
    await pickMac(scene);
    await shutOutMac(scene);
    expect(await helperOn(ada)).toBeUndefined();
    const [error] = await ada.store.setHelper({ identity: identityOf(mac) });
    expect(error?.code).toBe(PhotoError.NOT_FOUND);
    await expect.poll(() => helpingOn(mac), WAIT).not.toContain(identityOf(ada));

    const adaAgain = await startAgain(ada);
    await settle();
    expect(await helperOn(adaAgain)).toBeUndefined();
  },
  60_000,
);

it.each([{ joinsFirst: false }, { joinsFirst: true }])(
  "takes no request from a computer that was shut out (joined the album first: $joinsFirst)",
  async ({ joinsFirst }) => {
    const scene = await pairedComputer({ joinsFirst });
    const { mac } = scene;
    await pickMac(scene);
    await askedThroughMac(scene);
    const ada = await startAgain(scene.ada);
    await expect.poll(async () => (await requestsOn(ada)).length, WAIT).toBe(1);
    await stop(mac);
    await shutOutMac({ ada, mac });
    await expect.poll(() => requestsOn(ada), WAIT).toEqual([]);

    // It was off, so it still has the request and does not know yet.
    expect(helpingOn(mac)).toContain(identityOf(ada));
    await startAgain(mac);
    await settle();
    expect(await requestsOn(ada)).toEqual([]);
  },
  60_000,
);

it("ends the help of a computer that was taken out of the only album", async () => {
  const { ada, mac, id, memberKey } = await pairedComputer({ joinsFirst: true });
  await pickMac({ ada, mac });
  expect((await ada.store.removeMember(id, memberKey))[0]).toBeNull();
  await expect.poll(() => helperOn(ada), WAIT).toBeUndefined();
  const [error] = await ada.store.setHelper({ identity: identityOf(mac) });
  expect(error?.code).toBe(PhotoError.NOT_FOUND);
}, 60_000);

it("does not let the Admin pick a computer of somebody else, nor one that is nobody's", async () => {
  const { hub, ada } = await pairedComputer();
  const ben = await letIn(ada, { hub, name: "Ben" });
  const bensMac = await start(fakeStoreDeps({ hub, deviceName: "Ben's Mac", isComputer: true }));
  async function isRefused(): Promise<boolean> {
    const [error] = await ada.store.setHelper({ identity: identityOf(bensMac) });
    return error?.code === PhotoError.NOT_FOUND;
  }
  expect(await isRefused()).toBe(true);
  await addComputer(ben, { computer: bensMac });
  await expect.poll(() => photosSentTo(bensMac, { hub }), WAIT).toEqual(["ada.jpg"]);
  expect(await isRefused()).toBe(true);
}, 60_000);
