/** A viewer's report reaches the Admin's list, and only the Admin's phone is told when it changes. */
import { afterEach, expect, it } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../photo-store.ts";
import { createFakeHub, type FakeHub } from "../../test/fakes/fake-world.ts";
import { fakeStoreDeps, joinThroughAsk } from "../../test/fakes/fake-store-deps.ts";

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
  return { store, changes };
}

/** Resolves once `changes` has stopped growing for two polls in a row. */
async function untilQuiet(changes: unknown[]) {
  let last = -1;
  await expect
    .poll(() => {
      const quiet = changes.length === last;
      last = changes.length;
      return quiet;
    }, WAIT)
    .toBe(true);
}

/** Maya's album: Nils is a Collaborator, Vera only a Viewer who was never a collaborator. */
async function album() {
  const hub = createFakeHub();
  const [maya, nils, vera] = ["Maya", "Nils", "Vera"].map((deviceName) =>
    phone(hub, { deviceName }),
  );
  await Promise.all([maya, nils, vera].map(({ store }) => store.ready()));
  const [failed, created] = await maya.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id: albumId, shareKey } = created.folder;
  const nilsKey = await joinThroughAsk(maya.store, albumId, nils.store, shareKey);

  const code = (await maya.store.folders()).folders[0]?.invite?.code ?? "";
  await vera.store.ask({ code, owner: maya.store.identity() ?? "" });
  async function requesterKey() {
    const { requests } = await maya.store.requests();
    return requests.find((r) => r.requesterIdentity === vera.store.identity())?.requesterKey;
  }
  await expect.poll(requesterKey, WAIT).toBeDefined();
  await maya.store.respond(albumId, (await requesterKey()) ?? "", true, "reader");
  await expect.poll(async () => (await vera.store.folders()).folders.length, WAIT).toBe(1);
  // Each phone names the album by its own id.
  const veraAlbumId = (await vera.store.folders()).folders[0]?.id ?? "";

  await Promise.all([maya, nils].map(({ store }) => store.setActive(albumId)));
  await vera.store.setActive(veraAlbumId);
  return { maya, nils, vera, albumId, veraAlbumId, nilsKey };
}

it("lists a viewer's report for the Admin, and tells only the Admin's phone", async () => {
  const { maya, nils, vera, albumId, veraAlbumId, nilsKey } = await album();
  // Changes from joining have to be over, so what follows is from the report.
  await untilQuiet(maya.changes);
  await untilQuiet(nils.changes);
  maya.changes.length = 0;
  nils.changes.length = 0;

  const [failed] = await vera.store.report({
    folderId: veraAlbumId,
    about: { driveKey: nilsKey },
    reason: "other",
  });
  expect(failed).toBeNull();

  await expect
    .poll(async () => (await maya.store.flags({ folderId: albumId }))[1]?.flags, WAIT)
    .toEqual([
      expect.objectContaining({
        from: expect.objectContaining({ name: "Vera" }),
        about: expect.objectContaining({ driveKey: nilsKey }),
        reason: "other",
      }),
    ]);
  await expect.poll(() => maya.changes, WAIT).toContainEqual({ cause: "flags", folderId: albumId });
  expect(nils.changes.filter((change) => change.cause === "flags")).toEqual([]);
}, 30_000);
