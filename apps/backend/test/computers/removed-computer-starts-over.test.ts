/** A computer its person removed deletes everything at its next start once somebody asked for that (ADR 0009), on fake devices. */
import { afterEach, expect, it } from "vite-plus/test";
import { fakeStoreDeps } from "../fakes/fake-store-deps.ts";
import { createFakeHub } from "../fakes/fake-world.ts";
import {
  addComputer,
  addPhoto,
  closeDevices,
  type Device,
  identityOf,
  lostPhone,
  settle,
  start,
  startAgain,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

/** Whether the next start deletes everything, as the page of the computer says it. */
async function willStartOver({ store }: Device): Promise<boolean> {
  const computers = await store.computers();
  return computers.read().owner?.willStartOver === true;
}

/** Ada removed Mac, which has her album. */
async function removedComputer() {
  const hub = createFakeHub();
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
  const [failed] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  await addPhoto(ada, "ada.jpg");
  await addComputer(ada, { computer: mac });
  const [adas, macs] = await Promise.all([ada.store.computers(), mac.store.computers()]);
  expect(await adas.shutOut({ identity: identityOf(mac) })).toBeUndefined();
  await expect.poll(() => macs.read().owner?.isShutOut, WAIT).toBe(true);
  return { ada, mac, macs };
}

it("still starts over after a phone connects", async () => {
  const { ada, mac, macs } = await removedComputer();
  await stop(ada);
  expect(macs.startOver({ isWanted: true })).toBeUndefined();
  expect(await willStartOver(mac)).toBe(true);
  await startAgain(ada);
  await settle();
  expect(await willStartOver(mac)).toBe(true);
  expect(macs.startOver({ isWanted: false })).toBeUndefined();
  expect(await willStartOver(mac)).toBe(false);
}, 60_000);

/** Somebody asked Mac to delete everything. Then Ada's new phone, which took her old one's place, removed it. */
async function leftOutComputer() {
  const { fresh, mac } = await lostPhone();
  const [phones, macs] = await Promise.all([fresh.store.computers(), mac.store.computers()]);
  await expect
    .poll(() => phones.read().computers.map(({ identity }) => identity), WAIT)
    .toEqual([identityOf(mac)]);
  expect(macs.startOver({ isWanted: true })).toBeUndefined();
  expect(await phones.shutOut({ identity: identityOf(mac) })).toBeUndefined();
  await expect.poll(() => macs.read().owner?.isShutOut, WAIT).toBe(true);
  return { fresh, mac, macs };
}

it("still starts over when the new phone of its person removed it, and nobody can add it until then", async () => {
  const { fresh, mac, macs } = await leftOutComputer();
  await stop(fresh);
  await startAgain(fresh);
  await settle();
  expect(await willStartOver(mac)).toBe(true);
  expect(macs.showCode()).toBe("owned");
  expect(macs.read().code).toBeUndefined();
}, 60_000);

it("is nobody's computer again, and can be added, once somebody there keeps everything", async () => {
  const { macs } = await leftOutComputer();
  expect(macs.startOver({ isWanted: false })).toBeUndefined();
  expect(macs.read().owner).toBeUndefined();
  expect(macs.showCode()).toBeUndefined();
  expect(macs.read().code).toBeDefined();
}, 60_000);
