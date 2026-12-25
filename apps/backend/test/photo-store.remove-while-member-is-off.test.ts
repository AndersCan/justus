/** A Remove, or the delete of someone else's photo, finishes while a phone is off and part of its photo list never arrived. */
import { expect, it } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveEntry, DriveStore } from "../src/ports/drive-store.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";

/** What a listing does when a block of it is on no phone that can be reached. */
function neverArrives(): AsyncIterable<DriveEntry> {
  return { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };
}

it("Remove finishes though the photo list of a member whose phone is off never arrives", async () => {
  const hub = createFakeHub();
  function phone(deviceName: string) {
    const node = addFakeNode(hub);
    setFakeNodeConnected({ hub, node, connected: true });
    return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
  }
  const adaPhone = phone("Ada");
  const unreachable = new Set<string>();
  const openDrive = adaPhone.drives.open.bind(adaPhone.drives);
  adaPhone.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await openDrive(...args);
    const drive = opened[1];
    if (drive) {
      const list = drive.list.bind(drive);
      drive.list = (...asked: Parameters<Drive["list"]>) =>
        unreachable.has(drive.key) ? neverArrives() : list(...asked);
    }
    return opened;
  };
  const ada = createPhotoStore(adaPhone);
  const ben = createPhotoStore(phone("Ben"));
  const cyrus = createPhotoStore(phone("Cy"));
  const stores = [ada, ben, cyrus];
  await Promise.all(stores.map((store) => store.ready()));
  const [createError, created] = await ada.createFolder("Trip");
  if (createError) throw new Error(createError.message);
  const { id, shareKey } = created.folder;
  const benKey = await joinAsMember(ada, id, ben, shareKey);
  unreachable.add(await joinAsMember(ada, id, cyrus, shareKey));

  const [, removed] = await ada.removeMember(id, benKey);
  expect(removed).toEqual({ ok: true });
  await Promise.all(stores.map((store) => store.close()));
}, 20_000);

it.each([
  ["on the Admin's screen", true],
  ["in the part of the list that is here", false],
])(
  "the Admin can delete a photo that is %s though its adder's list never arrives whole",
  async (_, isShown) => {
    const hub = createFakeHub();
    function phone(deviceName: string) {
      const node = addFakeNode(hub);
      setFakeNodeConnected({ hub, node, connected: true });
      return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
    }
    const adaPhone = phone("Ada");
    const unreachable = new Set<string>();
    const openDrive = adaPhone.drives.open.bind(adaPhone.drives);
    adaPhone.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      const opened = await openDrive(...args);
      const drive = opened[1];
      if (drive) {
        const list = drive.list.bind(drive);
        drive.list = (...asked: Parameters<Drive["list"]>) => {
          // An older version is all here, unless the photo is only known from the screen.
          const isHere = !isShown && asked[1]?.older === true;
          return unreachable.has(drive.key) && !isHere ? neverArrives() : list(...asked);
        };
      }
      return opened;
    };
    const ada = createPhotoStore(adaPhone);
    const ben = createPhotoStore(phone("Ben"));
    await Promise.all([ada.ready(), ben.ready()]);
    const [createError, created] = await ada.createFolder("Trip");
    if (createError) throw new Error(createError.message);
    const { id, shareKey } = created.folder;
    const benKey = await joinAsMember(ada, id, ben, shareKey);
    const [addError, photo] = await ben.addBytes("sun.jpg", Buffer.from("sun"));
    if (addError) throw new Error(addError.message);
    if (isShown) await ada.list({ all: true });
    unreachable.add(benKey);

    const [, deleted] = await ada.remove(photo.id, id);
    expect(deleted).toEqual({ id: photo.id });
    await expect.poll(() => ben.list({ all: true }), { timeout: 8_000 }).toEqual([]);
    await Promise.all([ada.close(), ben.close()]);
  },
  20_000,
);

/** A read of bytes no phone in reach has: it ends only when the reader set a limit. */
function neverComes(timeoutMs: number | undefined): Promise<undefined> {
  return new Promise((resolve) => {
    if (timeoutMs !== undefined) setTimeout(() => resolve(undefined), timeoutMs);
  });
}

it.each([
  ["never says who they are", false],
  ["says who they are only while the album looks for it", true],
])(
  "removing someone whose phone %s finishes and leaves no open invitation of theirs",
  async (_, arrives) => {
    const hub = createFakeHub();
    function phone(deviceName: string) {
      const node = addFakeNode(hub);
      setFakeNodeConnected({ hub, node, connected: true });
      return fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() });
    }
    const adaPhone = phone("Ada");
    const ada = createPhotoStore(adaPhone);
    const ben = createPhotoStore(phone("Ben"));
    await Promise.all([ada.ready(), ben.ready()]);
    const [createError, created] = await ada.createFolder("Trip");
    if (createError) throw new Error(createError.message);
    const { id, shareKey } = created.folder;
    const benKey = await joinAsMember(ada, id, ben, shareKey);
    const benIdentity = ben.identity() ?? "";
    await Promise.all([ada.close(), ben.close()]);

    // Ben was invited again, his phone is off, and the file that says who he is never came.
    const file = join(adaPhone.storageDir, "justus.json");
    function saved() {
      return JSON.parse(adaPhone.fs.readFileSync(file, "utf8"));
    }
    const state = saved();
    Object.assign(state.folders[0], {
      invited: [benIdentity],
      invitedRoles: { [benIdentity]: "member" },
      answers: { [benIdentity]: "accepted" },
    });
    adaPhone.fs.writeFileSync(file, JSON.stringify(state));
    const adaRestarted = restarted(adaPhone);
    const { promise: looking, resolve: look } = Promise.withResolvers<void>();
    const openDrive = adaRestarted.drives.open.bind(adaRestarted.drives);
    adaRestarted.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      const opened = await openDrive(...args);
      const drive = opened[1];
      if (drive?.key === benKey) {
        const readSmall = drive.readSmall.bind(drive);
        drive.readSmall = (...asked: Parameters<Drive["readSmall"]>) => {
          const [path, , options] = asked;
          if (path !== "/device.json") return readSmall(...asked);
          // Only the Remove sets a limit; the reads of who is connected do not.
          if (options?.timeoutMs !== undefined) look();
          else if (arrives) return looking.then(() => readSmall(...asked));
          return neverComes(options?.timeoutMs);
        };
      }
      return opened;
    };
    const adaAgain = createPhotoStore(adaRestarted);
    await adaAgain.ready();
    const [, removed] = await adaAgain.removeMember(id, benKey);
    expect(removed).toEqual({ ok: true });
    const { invited = [], invitedRoles = {}, answers = {}, heldAsks = {} } = saved().folders[0];
    expect({ invited, invitedRoles, answers, heldAsks }).toEqual({
      invited: [],
      invitedRoles: {},
      answers: {},
      heldAsks: {},
    });
    await adaAgain.close();
  },
  40_000,
);
