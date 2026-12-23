/** Accepts whose phones are off while the Admin removes somebody: only those that could let that person back in end. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore, type PhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import {
  FakeLoopbackServer,
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import {
  addFakeNode,
  createFakeHub,
  type FakeNode,
  setFakeNodeConnected,
} from "./fakes/fake-world.ts";

const DEVICE = "/device.json";

type Hub = ReturnType<typeof createFakeHub>;

interface Phone {
  hub: Hub;
  node: FakeNode;
  deps: FakeStoreDeps;
  store: PhotoStore;
}

interface Reach {
  /** The files that say whose drive it is can be read. */
  devices: boolean;
}

/** The parts of a saved album these tests change. */
interface SavedAlbum {
  answers?: Record<string, string>;
  holders?: Record<string, string>;
  notes?: Record<string, { state: string }>;
}

function phone(hub: Hub, deviceName: string): Phone {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  return { hub, node, deps, store: createPhotoStore(deps) };
}

async function turnOff({ hub, node, store }: Phone): Promise<void> {
  await store.close();
  setFakeNodeConnected({ hub, node, connected: false });
}

async function turnOn({ hub, node, deps }: Phone, reach: Reach): Promise<Phone> {
  setFakeNodeConnected({ hub, node, connected: true });
  const again = restarted(deps);
  limitTo(reach, again);
  const store = createPhotoStore(again);
  await store.ready();
  return { hub, node, deps: again, store };
}

/** Without `devices`, no drive says whose it is, as when the only phone with that file is off. */
function limitTo(reach: Reach, deps: FakeStoreDeps): void {
  const openDrive = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const [, drive] = opened;
    if (drive) {
      const readSmall = drive.readSmall.bind(drive);
      const readBytes = drive.readBytes.bind(drive);
      drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) =>
        asked[0] === DEVICE && !reach.devices ? undefined : readSmall(...asked);
      drive.readBytes = async (...asked: Parameters<Drive["readBytes"]>) =>
        asked[0] === DEVICE && !reach.devices ? undefined : readBytes(...asked);
    }
    return opened;
  };
}

function stateFile(deps: FakeStoreDeps): string {
  return join(deps.storageDir, "justus.json");
}

function savedAlbum(deps: FakeStoreDeps): SavedAlbum {
  return JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8"))).folders[0];
}

function changeSaved(deps: FakeStoreDeps, change: (album: SavedAlbum) => SavedAlbum): void {
  const state = JSON.parse(String(deps.fs.readFileSync(stateFile(deps), "utf8")));
  state.folders[0] = change(state.folders[0]);
  deps.fs.writeFileSync(stateFile(deps), JSON.stringify(state));
}

/** Dora is in Ada's album, and Ada accepted Eve while Eve's phone was off. Ada's and Dora's phones are off now. */
async function eveAccepted() {
  const hub = createFakeHub();
  const [ada, dora, eve] = [phone(hub, "Ada"), phone(hub, "Dora"), phone(hub, "Eve")];
  await Promise.all([ada, dora, eve].map(({ store }) => store.ready()));
  const [failed, created] = await ada.store.createFolder("Trip");
  if (failed) throw new Error(failed.message);
  const { id, shareKey, invite } = created.folder;
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  const doraId = dora.store.identity() ?? "";
  const eveId = eve.store.identity() ?? "";
  await expect.poll(() => savedAlbum(ada.deps).holders?.[doraKey]).toBe(doraId);

  await eve.store.ask({ code: invite?.code ?? "", owner: ada.store.identity() ?? "" });
  const asks = async () => (await ada.store.requests()).requests;
  await expect.poll(async () => (await asks()).length, { timeout: 5_000 }).toBe(1);
  await turnOff(eve);
  const eveKey = (await asks())[0]?.requesterKey ?? "";
  expect((await ada.store.respond(id, eveKey, true, "reader"))[0]).toBeNull();
  await Promise.all([turnOff(ada), turnOff(dora)]);
  return { ada, eve, id, doraKey, doraId, eveId };
}

it("a Remove leaves the accept of somebody else whose phone is off", async () => {
  const { ada, eve, id, doraKey } = await eveAccepted();
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  reach.devices = true;
  const eveAgain = await turnOn(eve, reach);
  await expect
    .poll(async () => (await eveAgain.store.folders()).folders.length, { timeout: 8_000 })
    .toBe(1);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 40_000);

it("a Remove ends the accepts of the person removed, also one under an identity with no place in the album", async () => {
  const { ada, id, doraKey, doraId, eveId } = await eveAccepted();
  const other = "ab".repeat(32);
  changeSaved(ada.deps, (album) => ({
    ...album,
    answers: { ...album.answers, [doraId]: "accepted", [other]: "accepted" },
  }));
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  expect(savedAlbum(adaAgain.deps).answers).toEqual({ [eveId]: "accepted" });
  await adaAgain.store.close();
}, 40_000);

it("a Remove of somebody nothing says the identity of ends every accept still waiting", async () => {
  const { ada, id, doraKey } = await eveAccepted();
  changeSaved(ada.deps, ({ holders = {}, ...album }) => {
    const { [doraKey]: _dora, ...others } = holders;
    return { ...album, holders: others };
  });
  const reach = { devices: false };
  const adaAgain = await turnOn(ada, reach);
  expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();

  expect(savedAlbum(adaAgain.deps).answers ?? {}).toEqual({});
  await adaAgain.store.close();
}, 40_000);

it("a Remove also signs out the identity somebody asked under when their drive turned out to be another's", async () => {
  const { ada, eve, id, doraKey, eveId } = await eveAccepted();
  // Eve's phone fetches the accept, and her "in" with it.
  const [adaOn, eveOn] = [
    await turnOn(ada, { devices: true }),
    await turnOn(eve, { devices: true }),
  ];
  const noteOfEve = () => savedAlbum(adaOn.deps).notes?.[eveId]?.state;
  await expect.poll(noteOfEve, { timeout: 8_000 }).toBe("in");
  await Promise.all([turnOff(adaOn), turnOff(eveOn)]);
  const { holders = {} } = savedAlbum(ada.deps);
  const eveKey = Object.keys(holders).find((key) => holders[key] === eveId) ?? "";
  // The drive's own file, read after the accept, proves somebody else.
  const proven = "cd".repeat(32);
  changeSaved(ada.deps, (album) => ({ ...album, holders: { ...holders, [eveKey]: proven } }));
  const adaAgain = await turnOn(ada, { devices: false });
  expect((await adaAgain.store.removeMember(id, eveKey))[0]).toBeNull();

  const after = savedAlbum(adaAgain.deps).notes ?? {};
  expect(after[proven]?.state).toBe("out");
  expect(after[eveId]?.state).toBe("out");
  expect(after[holders[doraKey] ?? ""]?.state).toBe("in");
  await adaAgain.store.close();
}, 40_000);
