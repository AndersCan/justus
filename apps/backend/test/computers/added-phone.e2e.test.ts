/** Real phones: a person adds their old phone as they add a computer, and it saves their albums over WiFi. */
import { afterEach, expect, it } from "vite-plus/test";
import { type Peer, sharedAlbum } from "../p2p-scenarios.ts";
import { type Net, realNet } from "../real-peers.ts";

const WAIT = { timeout: 30_000, interval: 100 };

const nets: Net[] = [];
afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

interface AddPhoneOptions {
  old: Peer;
}

async function addPhone(phone: Peer, options: AddPhoneOptions): Promise<void> {
  const [shown, adding] = await Promise.all([
    options.old.store.computers(),
    phone.store.computers(),
  ]);
  expect(shown.showCode()).toBeUndefined();
  const { code } = shown.read();
  if (!code) throw new Error("the old phone shows no code");
  const { secret, computer, name } = code;
  expect(adding.add({ secret, computer, name })).toBeUndefined();
  await expect.poll(() => adding.read().adding?.state, WAIT).toBe("added");
  await expect.poll(() => shown.read().owner?.isShutOut, WAIT).toBe(false);
}

interface AddPhotoOptions {
  folderId: string;
  name: string;
  content: number;
}

async function addPhoto(phone: Peer, options: AddPhotoOptions): Promise<void> {
  const { folderId, name, content } = options;
  expect((await phone.store.setActive(folderId))[0]).toBeNull();
  const [error] = await phone.store.addBytes(name, new Uint8Array(200_000).fill(content));
  expect(error).toBeNull();
}

/** Every photo the phone holds in full, by name. */
async function photosOn(phone: Peer): Promise<string[]> {
  const photos = await phone.store.list({ all: true });
  const here = photos.filter(({ holders }) => holders?.here);
  const names = here.map(({ name }) => name);
  return names.toSorted();
}

it("an added phone saves every album over WiFi with no page open, and can start over", async () => {
  const net = await realNet();
  nets.push(net);
  const { joiner: ben, joinerFolderId: folderId } = await sharedAlbum(net, "Ada", "Ben");
  const old = await net.peer("Old phone", undefined, { isPhone: true });
  const own = await old.store.computers();
  expect(own.read()).toMatchObject({ isComputer: false, canShowCode: true });

  await addPhone(ben, { old });
  expect(own.read().canShowCode).toBeUndefined();
  const { computers } = (await ben.store.computers()).read();
  expect(computers).toEqual([expect.objectContaining({ isPhone: true, isOnline: true })]);

  expect((await old.store.setNetwork({ mobileData: false }))[0]).toBeNull();
  await expect.poll(() => photosOn(old), WAIT).toEqual(["a.jpg"]);
  await addPhoto(ben, { folderId, name: "wifi.jpg", content: 21 });
  await expect.poll(() => photosOn(old), WAIT).toEqual(["a.jpg", "wifi.jpg"]);

  expect((await old.store.setNetwork({ mobileData: true }))[0]).toBeNull();
  await addPhoto(ben, { folderId, name: "later.jpg", content: 22 });
  // Long enough for a photo to come: the ones before took less.
  await new Promise((done) => setTimeout(done, 5_000));
  expect(await photosOn(old)).toEqual(["a.jpg", "wifi.jpg"]);
  expect(own.read().saving).toMatchObject({ photosLeft: 1, isWaitingForWifi: true });
  expect((await old.store.setNetwork({ mobileData: false }))[0]).toBeNull();
  await expect.poll(() => photosOn(old), WAIT).toEqual(["a.jpg", "later.jpg", "wifi.jpg"]);
  expect(own.read().saving?.isWaitingForWifi).toBeUndefined();

  expect(own.startOver({ isWanted: true })).toBeUndefined();
  expect(own.read().owner?.willStartOver).toBe(true);
}, 120_000);

it("a phone with an album of its own shows no code and cannot be emptied as a computer", async () => {
  const net = await realNet();
  nets.push(net);
  const phone = await net.peer("Phone", undefined, { isPhone: true });
  expect((await phone.store.createFolder("Garden"))[0]).toBeNull();
  const own = await phone.store.computers();
  expect(own.read().canShowCode).toBeUndefined();
  expect(own.showCode()).toBe("owned");
  expect(own.startOver({ isWanted: true })).toBe("notOwned");
}, 60_000);
