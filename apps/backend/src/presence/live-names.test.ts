/** A person who changes their name is shown under the new name on the other phones, without a restart. */
import { afterEach, expect, it } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../photo-store.ts";
import { createFakeHub, type FakeHub } from "../../test/fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk, restarted } from "../../test/fakes/fake-store-deps.ts";

const WAIT = { timeout: 10_000 };
const open = new Set<PhotoStore>();
afterEach(async () => {
  await Promise.all([...open].map((store) => store.close()));
  open.clear();
});

interface PhoneOptions {
  deviceName: string;
}

function phone(hub: FakeHub, options: PhoneOptions) {
  const { deviceName } = options;
  const changes: { cause: string; folderId?: string }[] = [];
  const deps = fakeStoreDeps({
    hub,
    deviceName,
    onChanged: ({ cause, folderId }) => changes.push({ cause, folderId }),
  });
  const store = createPhotoStore(deps);
  open.add(store);
  return { store, deps, changes };
}

async function albumIdOf(store: PhotoStore): Promise<string | undefined> {
  return (await store.folders()).folders[0]?.id;
}

/** Whose name a phone shows on the first photo. */
async function author(store: PhotoStore): Promise<string | undefined> {
  return (await store.list())[0]?.member.name;
}

/** The names a phone shows in the People sheet. */
async function peopleOn(store: PhotoStore): Promise<string[]> {
  const { members } = await store.status();
  const names = members.map((member) => member.name);
  return names.sort((a, b) => a.localeCompare(b));
}

interface AskOptions {
  albumId: string;
  asker: PhotoStore;
}

async function askAsViewer(admin: PhotoStore, options: AskOptions) {
  const { albumId, asker } = options;
  const { folders } = await admin.folders();
  const code = folders.find((folder) => folder.id === albumId)?.invite?.code ?? "";
  await asker.ask({ code, owner: admin.identity() ?? "" });
  const requesterKey = async () => {
    const { requests } = await admin.requests();
    return requests.find((request) => request.requesterIdentity === asker.identity())?.requesterKey;
  };
  await expect.poll(requesterKey, WAIT).toBeDefined();
  await admin.respond(albumId, (await requesterKey()) ?? "", true, "reader");
  await expect.poll(() => albumIdOf(asker), WAIT).toBeDefined();
}

/** Maya's album: Nils can add photos, Vera can only look. Everybody sees everybody. */
async function album() {
  const hub = createFakeHub();
  const [maya, nils, vera] = ["Maya", "Nils", "Vera"].map((deviceName) =>
    phone(hub, { deviceName }),
  );
  await Promise.all([maya, nils, vera].map(({ store }) => store.ready()));
  const [failed, created] = await maya.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id: albumId, shareKey } = created.folder;
  await joinThroughAsk(maya.store, albumId, nils.store, shareKey);
  await askAsViewer(maya.store, { albumId, asker: vera.store });
  for (const { store } of [maya, nils, vera]) {
    await store.setActive((await albumIdOf(store)) ?? "");
    await expect.poll(() => peopleOn(store), WAIT).toEqual(["Maya", "Nils", "Vera"]);
  }
  return { maya, nils, vera, albumId };
}

it("shows the new name of somebody who can add photos in People and on their photos", async () => {
  const { maya, nils, vera } = await album();
  await nils.store.addBytes("a.jpg", new Uint8Array([1, 1, 1]), await albumIdOf(nils.store));
  await expect.poll(() => author(maya.store), WAIT).toBe("Nils");
  await expect.poll(() => author(vera.store), WAIT).toBe("Nils");
  await nils.store.setName("Nils B");
  for (const { store } of [maya, vera]) {
    await expect.poll(() => peopleOn(store), WAIT).toEqual(["Maya", "Nils B", "Vera"]);
    await expect.poll(() => author(store), WAIT).toBe("Nils B");
  }
}, 30_000);

it("shows the new name of somebody who can only look, and of the Admin", async () => {
  const { maya, nils, vera } = await album();
  await vera.store.setName("Vera B");
  await maya.store.setName("Maya B");
  for (const { store } of [maya, nils, vera]) {
    await expect.poll(() => peopleOn(store), WAIT).toEqual(["Maya B", "Nils", "Vera B"]);
  }
}, 30_000);

it("tells the screens to read again once the new name is known", async () => {
  const { maya, nils, albumId } = await album();
  // Changes from joining have to be over, so what follows is from the new name.
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  maya.changes.length = 0;
  await nils.store.setName("Nils B");
  await expect.poll(() => peopleOn(maya.store), WAIT).toContain("Nils B");
  await expect
    .poll(() => maya.changes, WAIT)
    .toContainEqual({ cause: "enroll", folderId: albumId });
}, 30_000);

it("keeps the new name after a restart with nobody else on", async () => {
  const { maya, nils, vera } = await album();
  await nils.store.setName("Nils B");
  await expect.poll(() => peopleOn(maya.store), WAIT).toContain("Nils B");
  for (const { store } of [maya, nils, vera]) {
    await store.close();
    open.delete(store);
  }
  const again = createPhotoStore(restarted(maya.deps));
  open.add(again);
  await again.ready();
  await expect.poll(() => peopleOn(again), WAIT).toEqual(["Maya", "Nils B", "Vera"]);
}, 30_000);

/** The name each person joined with, by the name shown now. */
async function joinedNames(store: PhotoStore) {
  const { members } = await store.status();
  return Object.fromEntries(members.map((member) => [member.name, member.joinedAs]));
}

it("tells the name each person joined with, next to the one they use now", async () => {
  const { maya, nils, vera } = await album();
  await nils.store.setName("Nils B");
  await vera.store.setName("Vera B");
  await maya.store.setName("Maya B");
  await expect
    .poll(() => joinedNames(maya.store), WAIT)
    .toEqual({ "Maya B": undefined, "Nils B": "Nils", "Vera B": "Vera" });
  // The Admin made the album, so there is no name she joined with.
  await expect
    .poll(() => joinedNames(nils.store), WAIT)
    .toEqual({ "Nils B": undefined, "Maya B": undefined, "Vera B": "Vera" });
}, 30_000);
