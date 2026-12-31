/** A phone starts while the Admin is off and the album's lists cannot be read: what is saved counts until they can. */
import { expect, it } from "vite-plus/test";
import type { PhotoStoreDeps } from "../src/photo-store.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { albumKeyFor, setFakeNodeConnected } from "./fakes/fake-world.ts";
import { gate } from "./fakes/late-files.ts";
import {
  doraInAdasAlbum,
  doraWithAPhoto,
  phone,
  type Phone,
  photosOn,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

type Push = Parameters<PhotoStoreDeps["onChanged"]>[0];

const MEMBERS = "/members.json";
const PEOPLE = [MEMBERS, "/viewers.json", "/earlier.json"];
const LISTS = [...PEOPLE, "/removed-people.json", "/deleted.json"];
const WAIT = { timeout: 15_000 };

interface StartOptions {
  paths: string[];
  devices?: boolean;
}

/** The phone's start while these files are late. `pushes` is what its page is told after the start. */
async function startWithout(who: Phone, options: StartOptions) {
  const { paths, devices = true } = options;
  const { open, opened } = gate();
  const pushes: Push[] = [];
  let isStarted = false;
  who.deps.onChanged = (push) => void (isStarted && pushes.push(push));
  const again = await turnOn(who, { devices, late: { paths, until: opened } });
  isStarted = true;
  return { again, arrive: open, pushes };
}

async function albumOn(who: Phone) {
  return (await who.store.folders()).folders[0];
}

async function roleOn(who: Phone): Promise<string | undefined> {
  return (await albumOn(who))?.role;
}

interface MembersOptions {
  shareKey: string;
  text: string;
}

/** The Admin's lists as somebody else wrote them. */
async function writeMembers(admin: Phone, options: MembersOptions) {
  const { shareKey, text } = options;
  const albumKey = albumKeyFor(admin.deps, { driveKey: shareKey });
  const [error, drive] = await admin.deps.drives.open(shareKey, { timeoutMs: 1_000, albumKey });
  if (error) throw error;
  await drive.put(MEMBERS, Buffer.from(text));
}

it("somebody removed meanwhile keeps what they had, and is removed once the Admin is back", async () => {
  const { ada, dora, id, doraKey } = await doraWithAPhoto();
  await turnOff(dora);
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await ada.store.addBytes("later.jpg", new Uint8Array([4, 5]), id);
  await turnOff(ada);

  const { again, arrive, pushes } = await startWithout(dora, { paths: LISTS });
  expect(await roleOn(again)).toBe("member");
  expect(await photosOn(again)).toEqual(["dora.jpg"]);
  arrive();
  const back = await turnOn(ada, { devices: true });
  await expect.poll(async () => (await albumOn(again))?.notice?.kind, WAIT).toBe("removed");
  expect(pushes).not.toEqual([]);
  expect(await photosOn(again)).toEqual(["dora.jpg"]);
  await Promise.all([turnOff(back), turnOff(again)]);
}, 60_000);

it("an album deleted for everyone meanwhile stays until the Admin is back, and goes then", async () => {
  const { ada, dora, id } = await doraWithAPhoto();
  await turnOff(dora);
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  await turnOff(ada);

  const { again, arrive, pushes } = await startWithout(dora, { paths: LISTS });
  expect(await roleOn(again)).toBe("member");
  expect(await photosOn(again)).toEqual(["dora.jpg"]);
  arrive();
  const back = await turnOn(ada, { devices: true });
  await expect.poll(async () => (await again.store.folders()).folders, WAIT).toEqual([]);
  expect(pushes).not.toEqual([]);
  await Promise.all([turnOff(back), turnOff(again)]);
}, 60_000);

it("an album whose delete note is here never shows, also while its lists are late", async () => {
  const { hub, ada, dora, id } = await doraInAdasAlbum();
  await turnOff(dora);
  setFakeNodeConnected({ hub, node: dora.node, connected: true });
  expect((await ada.store.deleteAlbum(id))[0]).toBeNull();
  await turnOff(ada);

  const { again } = await startWithout(dora, { paths: PEOPLE });
  expect((await again.store.folders()).folders).toEqual([]);
  await turnOff(again);
}, 60_000);

it("a Collaborator whom the late list does not name is a Viewer once it is here", async () => {
  const { ada, dora, shareKey } = await doraInAdasAlbum();
  await Promise.all([turnOff(ada), turnOff(dora)]);
  const { again, arrive, pushes } = await startWithout(dora, { paths: LISTS });
  expect(await roleOn(again)).toBe("member");
  const back = await turnOn(ada, { devices: true });
  await writeMembers(back, { shareKey, text: JSON.stringify({ version: 1, members: {} }) });
  arrive();
  await expect.poll(() => roleOn(again), WAIT).toBe("reader");
  expect(pushes).not.toEqual([]);
  await Promise.all([turnOff(back), turnOff(again)]);
}, 60_000);

it("a Collaborator made a Viewer meanwhile is one once the lists are here", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  await turnOff(dora);
  expect((await ada.store.makeViewer(id, doraKey))[0]).toBeNull();
  await turnOff(ada);
  const { again, arrive, pushes } = await startWithout(dora, { paths: LISTS });
  expect(await roleOn(again)).toBe("member");
  arrive();
  const back = await turnOn(ada, { devices: true });
  await expect.poll(() => roleOn(again), WAIT).toBe("reader");
  await expect.poll(() => pushes.map(({ cause }) => cause), WAIT).toContain("role");
  await Promise.all([turnOff(back), turnOff(again)]);
}, 60_000);

it("a Viewer is not a Collaborator again by the list from before", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  const members = { [doraKey]: { key: doraKey, name: "Dora" } };
  expect((await ada.store.makeViewer(id, doraKey))[0]).toBeNull();
  await expect.poll(() => roleOn(dora), WAIT).toBe("reader");
  await Promise.all([turnOff(ada), turnOff(dora)]);
  const old = new Map([[MEMBERS, JSON.stringify({ version: 1, members })]]);
  const again = await turnOn(dora, { devices: true, old });
  expect(await roleOn(again)).toBe("reader");
  await turnOff(again);
}, 60_000);

it("the photos of a blocked person stay hidden before and after the lists are read", async () => {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraWithAPhoto();
  const cleo = phone(hub, "Cleo");
  await cleo.store.ready();
  await joinAsMember(ada.store, id, cleo.store, shareKey);
  await ada.store.addBytes("ada.jpg", new Uint8Array([7, 8]), id);
  await expect.poll(() => photosOn(cleo), WAIT).toEqual(["ada.jpg", "dora.jpg"]);
  await expect.poll(() => savedAlbum(cleo.deps).holders?.[doraKey], WAIT).toBe(doraId);
  await Promise.all([ada, dora, cleo].map(turnOff));

  cleo.deps.isBlocked = (identity) => identity === doraId;
  const { again, arrive, pushes } = await startWithout(cleo, { paths: PEOPLE, devices: false });
  expect(await photosOn(again)).toEqual(["ada.jpg"]);
  arrive();
  // The first read of the people waited for the lists, and the page is told when it ends.
  await expect.poll(() => pushes.map(({ cause }) => cause), WAIT).toContain("enroll");
  expect(await photosOn(again)).toEqual(["ada.jpg"]);
  await turnOff(again);
}, 60_000);

async function isOff(who: Phone): Promise<boolean | undefined> {
  return (await albumOn(who))?.isSharingOff;
}

it("Sharing stays off before and after the lists are read", async () => {
  const { ada, dora, id, doraKey } = await doraInAdasAlbum();
  const off = { folderId: id, memberKey: doraKey, isOn: false };
  expect((await ada.store.setSharing(off))[0]).toBeNull();
  await expect.poll(() => isOff(dora), WAIT).toBe(true);
  await Promise.all([turnOff(ada), turnOff(dora)]);

  const { again, arrive, pushes } = await startWithout(dora, { paths: LISTS });
  expect(await isOff(again)).toBe(true);
  arrive();
  await expect.poll(() => pushes.map(({ cause }) => cause), WAIT).toContain("enroll");
  expect(await isOff(again)).toBe(true);
  await turnOff(again);
}, 60_000);
