/** An invite from somebody who is no friend: it shows while they share an album with this phone, and only then. */
import { afterEach, expect, it } from "vite-plus/test";
import type { P2pEvent } from "../src/p2p-log.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import {
  albumOf,
  closeDevices,
  type Device,
  identityOf,
  letIn,
  savedText,
  start,
  startAgain,
  stop,
  WAIT,
} from "./fakes/lost-phone.ts";
import { type FakeStoreDeps, fakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";

afterEach(closeDevices);

const PEOPLE_LISTS = ["/members.json", "/viewers.json"];

interface SharedAlbum {
  hub: FakeHub;
  ada: Device;
  ben: Device;
}

/** Ada is the Admin of "Trip", and Ben is in it. They are not friends. */
async function sharedAlbum(): Promise<SharedAlbum> {
  const hub = createFakeHub();
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const [failed] = await ada.store.createFolder("Trip");
  if (failed) throw failed;
  const ben = await letIn(ada, { hub, name: "Ben" });
  await expect.poll(() => savedHolders(ada), WAIT).toContain(identityOf(ben));
  return { hub, ada, ben };
}

/** Whom the phone knows by their drive in its albums, as saved. */
function savedHolders(device: Device): string[] {
  const { folders }: { folders: { holders?: Record<string, string> }[] } = JSON.parse(
    savedText(device),
  );
  return folders.flatMap(({ holders }) => Object.values(holders ?? {}));
}

interface InviteOptions {
  /** The identity of who is invited. */
  to: string;
  album?: string;
}

/** Makes the album, "Again" unless it is named, and invites `to`: how that ended for the sender. */
async function invite(from: Device, options: InviteOptions): Promise<string> {
  from.deps.offerReachMs = 3_000;
  const [failed, made] = await from.store.createFolder(options.album ?? "Again");
  if (failed) throw failed;
  const [error, sent] = await from.store.offerAlbum(made.folder.id, options.to);
  if (error) return error.message;
  return sent.waiting ? "waiting" : "seen";
}

async function albumsOffered({ store }: Device): Promise<string[]> {
  const { offers } = await store.folders();
  return offers.map(({ albumName }) => albumName);
}

interface LateOptions {
  paths: string[];
  /** Their identity drive is read at once: a connection is proven with it. */
  except?: string;
  until: Promise<void>;
}

/** The phone after a start, where reads of these files of other phones' drives wait for `until`. */
function readsLate(deps: FakeStoreDeps, options: LateOptions) {
  const again = restarted(deps);
  const open = again.drives.open.bind(again.drives);
  function late(drive: Drive): void {
    const read = drive.readSmall.bind(drive);
    drive.readSmall = async (...asked) => {
      if (options.paths.includes(asked[0]) && drive.key !== options.except) await options.until;
      return read(...asked);
    };
  }
  again.drives.open = async (...asked: Parameters<DriveStore["open"]>) => {
    const opened = await open(...asked);
    if (opened[1]) late(opened[1]);
    return opened;
  };
  return again;
}

function gate() {
  let open = () => {};
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}

it("shows after a start, before this phone read again who the sender is", async () => {
  const { ada, ben } = await sharedAlbum();
  const adas = identityOf(ada);
  await stop(ada);
  expect(await invite(ben, { to: adas })).toBe("waiting");

  const { open, opened } = gate();
  const late = { paths: ["/device.json"], except: identityOf(ben), until: opened };
  const again = await start(readsLate(ada.deps, late));
  await expect.poll(() => albumsOffered(again), WAIT).toEqual(["Again"]);
  open();
}, 60_000);

it("waits while this phone has not read yet who is in the album", async () => {
  const { ada, hub, ben } = await sharedAlbum();
  const cy = await letIn(ada, { hub, name: "Cy" });
  await expect.poll(() => savedHolders(cy), WAIT).toContain(identityOf(ben));
  const cys = identityOf(cy);
  await stop(cy);
  expect(await invite(ben, { to: cys })).toBe("waiting");

  const unsure: string[] = [];
  const { open, opened } = gate();
  const deps = readsLate(cy.deps, { paths: PEOPLE_LISTS, until: opened });
  const again = await start({ ...deps, log: ({ event }: P2pEvent) => void unsure.push(event) });
  await expect.poll(() => unsure, WAIT).toContain("offer.unsure");
  expect(await albumsOffered(again)).toEqual([]);
  open();
  await expect.poll(() => albumsOffered(again), WAIT).toEqual(["Again"]);
}, 60_000);

it("does not show one that was taken back while it waits", async () => {
  const { ada, hub, ben } = await sharedAlbum();
  const cy = await letIn(ada, { hub, name: "Cy" });
  await expect.poll(() => savedHolders(cy), WAIT).toContain(identityOf(ben));
  const cys = identityOf(cy);
  const unsure: string[] = [];
  const { open, opened } = gate();
  await stop(cy);
  const deps = readsLate(cy.deps, { paths: PEOPLE_LISTS, until: opened });
  const again = await start({ ...deps, log: ({ event }: P2pEvent) => void unsure.push(event) });
  expect(await invite(ben, { to: cys })).toBe("waiting");
  await expect.poll(() => unsure, WAIT).toContain("offer.unsure");

  const { folders } = await ben.store.folders();
  const made = folders.find(({ name }) => name === "Again");
  const [failed] = await ben.store.takeBackOffer(made?.id ?? "", cys);
  expect(failed).toBeNull();
  // Comes after the news that the first was taken back.
  expect(await invite(ben, { to: cys, album: "Later" })).toBe("waiting");
  open();
  await expect.poll(() => albumsOffered(again), WAIT).toContain("Later");
  expect(await albumsOffered(again)).toEqual(["Later"]);
}, 60_000);

const TURNED_DOWN = "The friend's phone turned the invite down";

it.each(["at once", "after a start"])(
  "is turned down from somebody removed, %s",
  async (when) => {
    const { ada, ben } = await sharedAlbum();
    const { id } = albumOf(ada);
    const [failed] = await ada.store.removeMember(id, albumOf(ben).driveKey);
    expect(failed).toBeNull();
    const adas = when === "at once" ? ada : await startAgain(ada);
    expect(await invite(ben, { to: identityOf(adas) })).toBe(TURNED_DOWN);
    expect(await albumsOffered(adas)).toEqual([]);
  },
  60_000,
);

it.each(["at once", "after a start"])(
  "is turned down from somebody who left, %s",
  async (when) => {
    const { ada, ben } = await sharedAlbum();
    const [failed] = await ben.store.leaveAlbum(albumOf(ben).id);
    expect(failed).toBeNull();
    await expect.poll(() => savedHolders(ada), WAIT).not.toContain(identityOf(ben));
    const adas = when === "at once" ? ada : await startAgain(ada);
    expect(await invite(ben, { to: identityOf(adas) })).toBe(TURNED_DOWN);
    expect(await albumsOffered(adas)).toEqual([]);
  },
  60_000,
);

it("is turned down from somebody who was removed while this phone was off", async () => {
  const { ada, hub, ben } = await sharedAlbum();
  const cy = await letIn(ada, { hub, name: "Cy" });
  await expect.poll(() => savedHolders(cy), WAIT).toContain(identityOf(ben));
  await stop(cy);
  const [failed] = await ada.store.removeMember(albumOf(ada).id, albumOf(ben).driveKey);
  expect(failed).toBeNull();
  const again = await startAgain(cy);
  expect(await invite(ben, { to: identityOf(again) })).toBe(TURNED_DOWN);
  expect(await albumsOffered(again)).toEqual([]);
}, 60_000);

it("does not show from somebody blocked", async () => {
  const { ada, ben } = await sharedAlbum();
  const bens = identityOf(ben);
  ada.deps.isBlocked = (identity) => identity === bens;
  await invite(ben, { to: identityOf(ada) });
  expect(await albumsOffered(ada)).toEqual([]);
}, 60_000);

it("shows from the Admin whose album this phone left", async () => {
  const { ada, ben } = await sharedAlbum();
  const [failed] = await ben.store.leaveAlbum(albumOf(ben).id);
  expect(failed).toBeNull();
  await expect.poll(() => savedHolders(ada), WAIT).not.toContain(identityOf(ben));
  await invite(ada, { to: identityOf(ben) });
  await expect.poll(() => albumsOffered(ben), WAIT).toEqual(["Again"]);
}, 60_000);
