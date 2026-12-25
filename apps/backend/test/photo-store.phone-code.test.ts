/** "Add a phone by its code": who gets the album for which code, on phones that share one hub. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import type { SyncStatus } from "./p2p-scenarios.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { FakeLoopbackServer, fakeStoreDeps, joinThroughAsk } from "./fakes/fake-store-deps.ts";

type Hub = ReturnType<typeof createFakeHub>;
type Store = ReturnType<typeof createPhotoStore>;
type Member = SyncStatus["members"][number];

interface PhoneOptions {
  deviceName: string;
  isBlocked?: (identity: string) => boolean;
}

function phone(hub: Hub, options: PhoneOptions) {
  const { deviceName, isBlocked } = options;
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  const store = createPhotoStore({ ...deps, ...(isBlocked ? { isBlocked } : {}) });
  function connect(connected: boolean) {
    setFakeNodeConnected({ hub, node, connected });
  }
  return Object.assign(store, { connect });
}

async function newAlbum(store: Store, name: string) {
  const [error, made] = await store.createFolder(name);
  if (error) throw new Error(error.message);
  return made.folder;
}

async function albumOn(store: Store, name: string) {
  return (await store.folders()).folders.find((folder) => folder.name === name);
}

async function peopleIn(store: Store) {
  return (await store.status()).members.map((member: Member) => member.name);
}

/** Ada's albums "Home", which Ben is in, and "Trip", which is open and where she is alone with one photo. */
async function twoAlbums(options: Pick<PhoneOptions, "isBlocked"> = {}) {
  const hub = createFakeHub();
  const ada = phone(hub, { deviceName: "Ada", ...options });
  const ben = phone(hub, { deviceName: "Ben" });
  await Promise.all([ada.ready(), ben.ready()]);
  const home = await newAlbum(ada, "Home");
  const benAtHome = await joinThroughAsk(ada, home.id, ben, home.shareKey);
  await expect
    .poll(async () => (await ada.status()).members.every((member: Member) => member.identity))
    .toBe(true);
  const trip = await newAlbum(ada, "Trip");
  expect((await ada.addBytes("beach.png", new Uint8Array([1, 2, 3]), trip.id))[0]).toBeNull();
  async function close() {
    await Promise.all([ada.close(), ben.close()]);
  }
  return { hub, ada, ben, home, benAtHome, trip, close };
}

it("somebody known from another album is invited, listed only once they join, and then gets the photos", async () => {
  const { ada, ben, benAtHome, trip, close } = await twoAlbums();

  expect((await ada.enroll(benAtHome))[0]).toBeNull();

  expect(await peopleIn(ada)).toEqual(["Ada"]);
  expect((await albumOn(ada, "Trip"))?.invitedFriends).toMatchObject([{ role: "member" }]);
  expect(await albumOn(ben, "Trip")).toBeUndefined();
  const [offer] = (await ben.folders()).offers;
  expect(offer?.albumName).toBe("Trip");

  expect((await ben.joinOffer(offer?.code ?? "", offer?.owner ?? ""))[0]).toBeNull();
  await expect
    .poll(async () => (await albumOn(ben, "Trip"))?.role, { timeout: 8_000 })
    .toBe("member");
  await ben.setActive((await albumOn(ben, "Trip"))?.id ?? "");
  await expect
    .poll(async () => (await ben.list({ all: true })).map(({ name }) => name), { timeout: 8_000 })
    .toEqual(["beach.png"]);
  await ada.setActive(trip.id);
  expect(await peopleIn(ada)).toEqual(["Ada", "Ben"]);
  await close();
}, 40_000);

it("a code of nobody known is refused, and nobody is listed or invited", async () => {
  const { hub, ada, close } = await twoAlbums();
  const eve = phone(hub, { deviceName: "Eve" });
  await eve.ready();
  const { driveKey } = await newAlbum(eve, "Eve's own");

  const [refused] = await ada.enroll(driveKey);

  expect(refused?.code).toBe(PhotoError.PHONE_CODE_UNKNOWN);
  expect(await peopleIn(ada)).toEqual(["Ada"]);
  expect((await albumOn(ada, "Trip"))?.invitedFriends ?? []).toEqual([]);
  expect((await eve.folders()).offers).toEqual([]);
  await Promise.all([close(), eve.close()]);
}, 20_000);

it("a blocked person's code invites nobody", async () => {
  let hasBlocked = false;
  const { ada, ben, benAtHome, close } = await twoAlbums({ isBlocked: () => hasBlocked });
  hasBlocked = true;

  expect((await ada.enroll(benAtHome))[0]?.code).toBe(PhotoError.PHONE_CODE_UNKNOWN);

  expect((await ben.folders()).offers).toEqual([]);
  await close();
}, 20_000);

it("a Viewer's code lets them add photos, and a Collaborator's or this phone's own changes nothing", async () => {
  const { ada, ben, home, benAtHome, trip, close } = await twoAlbums();
  await ada.setActive(home.id);
  expect((await ada.enroll(trip.driveKey))[0]?.code).toBe(PhotoError.INVALID_KEY);
  expect((await ada.enroll(benAtHome))[0]?.code).toBe(PhotoError.ALREADY_ENROLLED);
  expect((await ada.makeViewer(home.id, benAtHome))[0]).toBeNull();
  await expect
    .poll(async () => (await albumOn(ben, "Home"))?.role, { timeout: 5_000 })
    .toBe("reader");

  expect((await ada.enroll(benAtHome))[0]).toBeNull();

  await expect
    .poll(async () => (await albumOn(ben, "Home"))?.role, { timeout: 5_000 })
    .toBe("member");
  expect((await ben.folders()).offers).toEqual([]);
  await close();
}, 20_000);

it("someone who declined an invite sees it again when their code is pasted again", async () => {
  const { ada, ben, benAtHome, close } = await twoAlbums();
  expect((await ada.enroll(benAtHome))[0]).toBeNull();
  const [offer] = (await ben.folders()).offers;
  expect((await ben.declineOffer(offer?.code ?? "", offer?.owner ?? ""))[0]).toBeNull();
  await expect
    .poll(async () => (await albumOn(ada, "Trip"))?.declinedFriends?.length, { timeout: 5_000 })
    .toBe(1);

  expect((await ada.enroll(benAtHome))[0]).toBeNull();

  expect((await ben.folders()).offers).toHaveLength(1);
  await close();
}, 20_000);

it("a No that arrives while the invite is on its way counts: nobody is told it was sent", async () => {
  const { ada, ben, benAtHome, close } = await twoAlbums();
  expect((await ada.enroll(benAtHome))[0]).toBeNull();
  const [offer] = (await ben.folders()).offers;
  ben.connect(false);
  expect((await ben.declineOffer(offer?.code ?? "", offer?.owner ?? ""))[0]).toBeNull();

  const adding = ada.enroll(benAtHome);
  await new Promise((resolve) => setTimeout(resolve, 100));
  ben.connect(true);

  expect((await adding)[0]?.code).toBe(PhotoError.FRIEND_REFUSED);
  expect((await albumOn(ada, "Trip"))?.invitedFriends ?? []).toEqual([]);
  await close();
}, 50_000);
