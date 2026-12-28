/** An album a person's computer gave to their new phone, and one it keeps for them, on fake devices. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import { writeDeviceList } from "../../src/devices/device-texts.ts";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import {
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "../fakes/fake-store-deps.ts";
import { createFakeHub } from "../fakes/fake-world.ts";

const WAIT = { timeout: 15_000, interval: 50 };

type Device = { deps: FakeStoreDeps; store: PhotoStore };

const open: Device[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map(({ store }) => store.close()));
});

async function start(deps: FakeStoreDeps): Promise<Device> {
  const device = { deps, store: createPhotoStore(deps) };
  open.push(device);
  await device.store.ready();
  return device;
}

async function startAgain(device: Device): Promise<Device> {
  open.splice(open.indexOf(device), 1);
  await device.store.close();
  return start(restarted(device.deps));
}

async function albumsOn(device: Device) {
  const { folders } = await device.store.folders();
  return folders;
}

/** Ada's album with Ben in it, also on Ben's Mac. */
async function albumOnMac() {
  const hub = createFakeHub();
  const [ada, ben, mac] = await Promise.all([
    start(fakeStoreDeps({ hub, deviceName: "Ada" })),
    start(fakeStoreDeps({ hub, deviceName: "Ben" })),
    start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true })),
  ]);
  const [failed, created] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, ben.store, shareKey);
  const [shown, adding] = await Promise.all([mac.store.computers(), ben.store.computers()]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(adding.add({ secret, computer, name })).toBeUndefined();
  await expect.poll(async () => (await albumsOn(mac)).length, WAIT).toBe(1);
  return { hub, ada, ben, mac, id };
}

it("is only to look at on a new phone until the old one says yes, and then it can leave it for good", async () => {
  const { hub, ben, mac } = await albumOnMac();
  expect((await albumsOn(mac))[0]?.keptForPerson).toEqual({});
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben" }));
  const [shown, bringing] = await Promise.all([
    mac.store.newPhoneCodes(),
    fresh.store.newPhoneCodes(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the computer shows no code");
  const { secret, computer, name } = code;
  expect(bringing.bring({ secret, computer, name })).toBeUndefined();
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBe(1);
  const [album] = await albumsOn(fresh);
  expect(album?.keptForPerson).toEqual({});
  const [tooSoon] = await fresh.store.leaveAlbum(album?.id ?? "", { isUnchecked: true });
  expect(tooSoon?.code).toBe("justus.photos/new-phone-cannot-delete-yet");
  // It makes a friend link of its own already.
  expect((await fresh.store.friendLinks()).link()).toBeDefined();
  expect((await ben.store.friendLinks()).link()).toBeDefined();

  const old = await ben.store.newPhoneCodes();
  await expect.poll(() => old.read().questions.length, WAIT).toBe(1);
  const phone = old.read().questions[0]?.phone ?? "";
  expect(await old.answer({ phone, isMine: true })).toBeUndefined();
  await expect.poll(async () => (await albumsOn(fresh))[0]?.keptForPerson, WAIT).toBeUndefined();
  expect((await ben.store.friendLinks()).link()).toBeUndefined();
  expect((await fresh.store.friendLinks()).link()).toBeDefined();

  const left = await fresh.store.leaveAlbum(album?.id ?? "", { isUnchecked: true });
  expect(left).toEqual([null, { ok: true }]);
  await expect.poll(async () => (await albumsOn(fresh)).length, WAIT).toBe(0);
  const again = await startAgain(fresh);
  await new Promise((done) => setTimeout(done, 1_500));
  expect(await albumsOn(again)).toEqual([]);
}, 60_000);

it("stays on the computer when the Admin deletes it while the phone's list lacks the computer", async () => {
  const { ada, ben, mac, id } = await albumOnMac();
  const person = ben.store.identity();
  if (person === undefined) throw new Error("the phone has no identity yet");
  open.splice(open.indexOf(mac), 1);
  await mac.store.close();
  // The phone was put back from a copy older than the computer.
  const [error, list] = await writeDeviceList(
    (m: Uint8Array) => ben.deps.drives.signAsIdentity(m),
    {
      v: 1,
      person,
      from: person,
      counter: 100,
      computers: [],
      shutOut: [],
    },
  );
  if (error) throw error;
  open.splice(open.indexOf(ben), 1);
  await ben.store.close();
  const file = join(mac.deps.storageDir, "devices.json");
  const saved: { people: { person: string; lists: unknown[] }[] } = JSON.parse(
    String(mac.deps.fs.readFileSync(file, "utf8")),
  );
  for (const each of saved.people) if (each.person === person) each.lists = [list];
  mac.deps.fs.writeFileSync(file, JSON.stringify(saved));

  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  const again = await start(restarted(mac.deps));
  await expect
    .poll(async () => (await albumsOn(again)).map(({ notice }) => notice?.kind), WAIT)
    .toEqual(["removed"]);
}, 60_000);
