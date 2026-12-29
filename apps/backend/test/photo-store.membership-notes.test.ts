/** The Admin's phone signs who is in an album and who was removed; the other phones keep those notes and hand them on. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import type { MembershipNote } from "../src/albums/membership-note.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";

type Hub = ReturnType<typeof createFakeHub>;
type Notes = Record<string, MembershipNote>;

interface SavedState {
  folders: { shareKey: string; notes?: Notes }[];
}

/** A phone that can be turned off and on, and that can be kept from reading some files of the others. */
function phone(hub: Hub, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const unreadable = new Set<string>();
  function limited(made: ReturnType<typeof fakeStoreDeps>) {
    const open = made.drives.open.bind(made.drives);
    made.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      const opened = await open(...args);
      const drive = opened[1];
      if (drive) hideFiles(drive, unreadable);
      return opened;
    };
    return made;
  }
  let deps = limited(fakeStoreDeps({ hub, node, deviceName, server: new FakeLoopbackServer() }));
  const file = join(deps.storageDir, "justus.json");
  const self = {
    unreadable,
    store: createPhotoStore(deps),
    saved: (): SavedState => JSON.parse(deps.fs.readFileSync(file, "utf8")),
    save: (state: SavedState) => deps.fs.writeFileSync(file, JSON.stringify(state), "utf8"),
    async off() {
      await self.store.close();
      setFakeNodeConnected({ hub, node, connected: false });
    },
    async on() {
      setFakeNodeConnected({ hub, node, connected: true });
      deps = limited(restarted(deps));
      self.store = createPhotoStore(deps);
      await self.store.ready();
    },
  };
  return self;
}

type Phone = ReturnType<typeof phone>;

function hideFiles(drive: Drive, unreadable: ReadonlySet<string>): void {
  const readBytes = drive.readBytes.bind(drive);
  const readSmall = drive.readSmall.bind(drive);
  const wholeHere = drive.wholeHere.bind(drive);
  drive.wholeHere = async (...args) => (unreadable.has(args[0]) ? "notHere" : wholeHere(...args));
  drive.readBytes = async (...args) => (unreadable.has(args[0]) ? undefined : readBytes(...args));
  drive.readSmall = async (...args) => (unreadable.has(args[0]) ? undefined : readSmall(...args));
}

const phones: Phone[] = [];
afterEach(async () => {
  await Promise.all(phones.splice(0).map(({ store }) => store.close()));
});

/** Ada's album with Ben and Dora in it. */
async function trip() {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  const dora = phone(hub, "Dora");
  phones.push(ada, ben, dora);
  await Promise.all(phones.map(({ store }) => store.ready()));
  const [error, created] = await ada.store.createFolder("Trip");
  if (error) throw new Error(error.message);
  const { id, shareKey } = created.folder;
  await joinAsMember(ada.store, id, ben.store, shareKey);
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  const benId = ben.store.identity() ?? "";
  const doraId = dora.store.identity() ?? "";
  return { ada, ben, dora, id, shareKey, doraKey, benId, doraId };
}

/** What a phone's saved notes say about a person, such as "out 2". */
function noteOn(holder: Phone, identity: string): string {
  const [album] = holder.saved().folders;
  const note = album?.notes?.[identity];
  return note ? `${note.state} ${note.counter}` : "none";
}

interface WantedNote {
  /** Identity of the person. */
  about: string;
  says: string;
}

function untilNote(holder: Phone, options: WantedNote): Promise<void> {
  const { about, says } = options;
  return expect.poll(() => noteOn(holder, about), { timeout: 10_000, interval: 20 }).toBe(says);
}

async function noticeOn(holder: Phone): Promise<string | undefined> {
  return (await holder.store.folders()).folders[0]?.notice?.kind;
}

it("an accept carries the signed note, and its owner shows it to the others", async () => {
  const { ada, ben, dora, benId, doraId } = await trip();
  expect(noteOn(ada, doraId)).toBe("in 1");
  expect(noteOn(dora, doraId)).toBe("in 1");
  expect(noteOn(ben, benId)).toBe("in 1");
  await untilNote(ben, { about: doraId, says: "in 1" });
}, 30_000);

it("someone removed while their phone is off hears it from another member", async () => {
  const { ada, ben, dora, id, doraKey, doraId } = await trip();
  await dora.off();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  expect(noteOn(ada, doraId)).toBe("out 2");
  await untilNote(ben, { about: doraId, says: "out 2" });
  await ada.off();

  dora.unreadable.add("/removed-people.json");
  await dora.on();
  await expect.poll(() => noticeOn(dora), { timeout: 10_000 }).toBe("removed");
  expect(noteOn(dora, doraId)).toBe("out 2");
}, 30_000);

it("an accept after a Remove counts over the note of the Remove", async () => {
  const { ada, ben, dora, id, shareKey, doraKey, doraId } = await trip();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await untilNote(dora, { about: doraId, says: "out 2" });
  await untilNote(ben, { about: doraId, says: "out 2" });
  // Dora's phone starts afresh with the album: only the other phones still say "out".
  const [copy] = (await dora.store.folders()).folders;
  expect((await dora.store.leaveAlbum(copy?.id ?? ""))[0]).toBeNull();
  // Until it restarts, Ada's phone hides new asks from the drive it just removed.
  await ada.off();
  await ada.on();
  await joinAsMember(ada.store, id, dora.store, shareKey);
  expect(noteOn(ada, doraId)).toBe("in 3");
  await untilNote(ben, { about: doraId, says: "in 3" });
  expect(await noticeOn(dora)).toBeUndefined();
}, 30_000);

it("the Admin's start signs a note for everybody listed without one", async () => {
  const { ada, benId, doraId } = await trip();
  await ada.off();
  const state = ada.saved();
  for (const folder of state.folders) delete folder.notes;
  ada.save(state);
  await ada.on();
  await untilNote(ada, { about: benId, says: "in 1" });
  await untilNote(ada, { about: doraId, says: "in 1" });
}, 30_000);

it("a drive that nothing says the holder of ends the note of who had it, and reaches them", async () => {
  const { ada, dora, doraId } = await trip();
  await Promise.all([ada.off(), dora.off()]);
  // An album from before the app saved whose drive each one is.
  const state = ada.saved();
  const folders = state.folders.map((folder) => {
    return { ...folder, holders: undefined, answers: undefined, areHoldersKnown: undefined };
  });
  ada.save({ ...state, folders });
  ada.unreadable.add("/device.json");
  await ada.on();
  await untilNote(ada, { about: doraId, says: "out 2" });

  ada.unreadable.clear();
  await dora.on();
  await untilNote(dora, { about: doraId, says: "out 2" });
}, 40_000);
