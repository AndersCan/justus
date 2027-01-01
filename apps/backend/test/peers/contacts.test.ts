/**
 * The people an album phone can reach: who is in its albums (once per album),
 * the Admins it asked to join, and who is gone after leaving. Over the checked fake drives.
 */
import { afterEach, describe, expect, it } from "vite-plus/test";
import nodeCrypto from "node:crypto";
import { inviteTopic } from "../../src/membership/invite.ts";
import { createPhotoStore, type PhotoStore } from "../../src/photo-store.ts";
import type { Contact } from "../../src/peers/contacts.ts";
import { createFakeHub, type FakeHub } from "../fakes/fake-world.ts";
import { fakeStoreDeps, joinAsMember } from "../fakes/fake-store-deps.ts";
import { addComputer, closeDevices, start } from "../fakes/lost-phone.ts";

/** Bare's hashes are Node's. */
const bareCrypto = nodeCrypto as unknown as typeof import("bare-crypto");

interface Device {
  store: PhotoStore;
}

interface AlbumRef {
  id: string;
  shareKey: string;
}

interface MakeAlbumOptions {
  name: string;
}

interface WaitOptions {
  what: string;
}

interface ContactsOfOptions {
  identity: string;
}

interface JoinOptions {
  album: AlbumRef;
  member: Device;
}

function device(name: string, hub: FakeHub): Device {
  const deps = fakeStoreDeps({ hub, deviceName: name });
  return { store: createPhotoStore(deps) };
}

/** The identity of a phone, which is known once its store is ready. */
function identityOf(store: PhotoStore): string {
  const identity = store.identity();
  if (identity === undefined) throw new Error("the phone has no identity yet");
  return identity;
}

/** Polls every 20 ms for up to 10 s until `check` holds; throws naming `what` if it never does. */
async function waitFor(check: () => Promise<boolean>, options: WaitOptions): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${options.what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Creates an album on `admin` and returns its id and share key. */
async function makeAlbum(admin: Device, options: MakeAlbumOptions): Promise<AlbumRef> {
  await admin.store.ready();
  const [error, created] = await admin.store.createFolder(options.name);
  if (error) throw error;
  return { id: created.folder.id, shareKey: created.folder.shareKey };
}

/** Joins the album as a Member and returns the Member's own folder id for it. */
async function joinAlbum(admin: Device, options: JoinOptions): Promise<string> {
  const { album, member } = options;
  await member.store.ready();
  await joinAsMember(admin.store, album.id, member.store, album.shareKey);
  const folders = (await member.store.folders()).folders;
  const mine = folders.find((folder) => folder.shareKey === album.shareKey);
  if (!mine) throw new Error("the Member has no folder for the album after joining");
  return mine.id;
}

/** The contacts of `store` that are the phone with `identity`. */
async function contactsOf(store: PhotoStore, options: ContactsOfOptions): Promise<Contact[]> {
  const contacts = await store.contacts();
  return contacts.filter((contact) => contact.identity === options.identity);
}

describe("contacts", () => {
  it("a member of an album is a contact with name, album and identity", async () => {
    const hub = createFakeHub();
    const admin = device("Nils", hub);
    const maya = device("Maya", hub);
    const album = await makeAlbum(admin, { name: "Hytta" });
    await joinAlbum(admin, { album, member: maya });
    const identity = identityOf(maya.store);

    await waitFor(async () => (await contactsOf(admin.store, { identity })).length > 0, {
      what: "Maya",
    });
    expect(await contactsOf(admin.store, { identity })).toEqual([
      expect.objectContaining({ name: "Maya", album: "Hytta", identity }),
    ]);
  });

  it("this phone itself is not one of its contacts", async () => {
    const hub = createFakeHub();
    const admin = device("Nils", hub);
    const maya = device("Maya", hub);
    const album = await makeAlbum(admin, { name: "Hytta" });
    await joinAlbum(admin, { album, member: maya });
    const ownIdentity = identityOf(admin.store);
    const mayaIdentity = identityOf(maya.store);

    await waitFor(
      async () => (await contactsOf(admin.store, { identity: mayaIdentity })).length > 0,
      { what: "Maya" },
    );
    expect(await contactsOf(admin.store, { identity: ownIdentity })).toEqual([]);
  });

  it("somebody in two albums is a contact once per album", async () => {
    const hub = createFakeHub();
    const admin = device("Nils", hub);
    const maya = device("Maya", hub);
    const hytta = await makeAlbum(admin, { name: "Hytta" });
    const strand = await makeAlbum(admin, { name: "Strand" });
    await joinAlbum(admin, { album: hytta, member: maya });
    await joinAlbum(admin, { album: strand, member: maya });
    const identity = identityOf(maya.store);

    await waitFor(async () => (await contactsOf(admin.store, { identity })).length === 2, {
      what: "Maya in two albums",
    });
    const contacts = await contactsOf(admin.store, { identity });
    const albums = contacts.map(({ album }) => album);
    expect(albums.sort()).toEqual(["Hytta", "Strand"]);
    // Each album leads to her phone by its own drive, never by who she is.
    const topics = new Set([identity, ...contacts.map(({ topic }) => topic)]);
    expect(topics.size).toBe(3);
  });

  it("an asker waiting to be let in sees the Admin it asked", async () => {
    const hub = createFakeHub();
    const admin = device("Nils", hub);
    const sam = device("Sam", hub);
    const album = await makeAlbum(admin, { name: "Hytta" });
    await sam.store.ready();
    const adminIdentity = identityOf(admin.store);
    const folders = (await admin.store.folders()).folders;
    const code = folders.find((folder) => folder.id === album.id)?.invite?.code;
    if (!code) throw new Error("the album has no invite code");

    const [error] = await sam.store.ask({ code, owner: adminIdentity });
    if (error) throw error;
    await waitFor(
      async () => (await contactsOf(sam.store, { identity: adminIdentity })).length > 0,
      { what: "the Admin Sam asked" },
    );
    expect(await contactsOf(sam.store, { identity: adminIdentity })).toEqual([
      // Asked for on the invite, which the Admin's phone listens on.
      expect.objectContaining({
        id: adminIdentity,
        identity: adminIdentity,
        topic: inviteTopic(code, bareCrypto).toString("hex"),
      }),
    ]);
  });

  it("after leaving the album, the one who left is gone from its contacts", async () => {
    const hub = createFakeHub();
    const admin = device("Nils", hub);
    const maya = device("Maya", hub);
    const album = await makeAlbum(admin, { name: "Hytta" });
    const mineId = await joinAlbum(admin, { album, member: maya });
    const identity = identityOf(maya.store);
    await waitFor(async () => (await contactsOf(admin.store, { identity })).length > 0, {
      what: "Maya",
    });

    const [error] = await maya.store.leaveAlbum(mineId);
    if (error) throw error;
    await waitFor(async () => (await contactsOf(admin.store, { identity })).length === 0, {
      what: "Maya to be gone",
    });
    expect(await contactsOf(admin.store, { identity })).toEqual([]);
  });
});

describe("own computers", () => {
  afterEach(closeDevices);

  it("a computer of this phone's person is a contact once, by name, until it is shut out", async () => {
    const hub = createFakeHub();
    const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
    const mac = await start(
      fakeStoreDeps({ hub, deviceName: "Mac", computerName: "Mac", isComputer: true }),
    );
    await addComputer(ada, { computer: mac });
    const macIdentity = identityOf(mac.store);
    await waitFor(
      async () => (await contactsOfMac(ada.store, { identity: macIdentity })).length > 0,
      {
        what: "Mac as own computer",
      },
    );
    expect(await contactsOfMac(ada.store, { identity: macIdentity })).toEqual([
      expect.objectContaining({
        id: macIdentity,
        name: "Mac",
        album: "",
        isOwnComputer: true,
      }),
    ]);

    const computers = await ada.store.computers();
    expect(await computers.shutOut({ identity: macIdentity })).toBeUndefined();
    await waitFor(
      async () => (await contactsOfMac(ada.store, { identity: macIdentity })).length === 0,
      {
        what: "Mac shut out",
      },
    );
    expect(await contactsOfMac(ada.store, { identity: macIdentity })).toEqual([]);
  });

  it("on one of the person's computers, the other computers are contacts and it is not", async () => {
    const hub = createFakeHub();
    const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
    const mac = await start(
      fakeStoreDeps({ hub, deviceName: "Mac", computerName: "Mac", isComputer: true }),
    );
    const iMac = await start(
      fakeStoreDeps({ hub, deviceName: "iMac", computerName: "iMac", isComputer: true }),
    );
    await addComputer(ada, { computer: mac });
    await addComputer(ada, { computer: iMac });
    const iMacIdentity = identityOf(iMac.store);
    const macIdentity = identityOf(mac.store);
    await waitFor(
      async () => (await contactsOfMac(mac.store, { identity: iMacIdentity })).length > 0,
      {
        what: "iMac as the other own computer",
      },
    );
    expect(await contactsOfMac(mac.store, { identity: iMacIdentity })).toEqual([
      expect.objectContaining({ id: iMacIdentity, name: "iMac", isOwnComputer: true }),
    ]);
    expect(await contactsOfMac(mac.store, { identity: macIdentity })).toEqual([]);
  });

  it("ownComputerIdentities gives the added computer, and not one that was removed", async () => {
    const hub = createFakeHub();
    const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
    const mac = await start(
      fakeStoreDeps({ hub, deviceName: "Mac", computerName: "Mac", isComputer: true }),
    );
    await addComputer(ada, { computer: mac });
    const macIdentity = identityOf(mac.store);
    await waitFor(async () => (await ada.store.ownComputerIdentities()).includes(macIdentity), {
      what: "Mac among the own computer identities",
    });
    expect(await ada.store.ownComputerIdentities()).toEqual([macIdentity]);

    const computers = await ada.store.computers();
    expect(await computers.shutOut({ identity: macIdentity })).toBeUndefined();
    await waitFor(async () => (await ada.store.ownComputerIdentities()).length === 0, {
      what: "Mac no longer among the own computer identities",
    });
    expect(await ada.store.ownComputerIdentities()).toEqual([]);
  });
});

interface ContactsOfMacOptions {
  identity: string;
}

/** The contacts of `store` that are the computer with `identity`. */
function contactsOfMac(store: PhotoStore, options: ContactsOfMacOptions): Promise<Contact[]> {
  return contactsOf(store, options);
}
