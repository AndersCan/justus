/**
 * Blocking a person on this phone: their photos are hidden from the gallery,
 * their asks are declined and never listed, and unblocking brings the photos
 * back. The block set is a plain fake; the Admin's own identity is never hidden.
 */
import { describe, it, expect } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import {
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  peerPhone,
} from "./fakes/fake-store-deps.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface UntilOptions {
  ms?: number;
}

async function until(
  done: () => boolean | Promise<boolean>,
  options: UntilOptions = {},
): Promise<void> {
  const deadline = Date.now() + (options.ms ?? 3_000);
  while (!(await done()) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

interface BuildStoreOptions {
  hub: FakeHub;
  deps?: Partial<FakeStoreDeps>;
}

function buildStore(name: string, options: BuildStoreOptions) {
  const full = fakeStoreDeps({ hub: options.hub, deviceName: name, ...options.deps });
  return { store: createPhotoStore(full), deps: full };
}

function identityOf(peer: { store: { debugState(): unknown } }): string {
  const state = peer.store.debugState() as { identityDrive: string };
  return state.identityDrive;
}

interface Change {
  cause?: string;
  folderId?: string;
}

it("shows no album invite of a blocked friend, tells them nothing, and shows it after an unblock", async () => {
  const hub = createFakeHub();
  const blocked = new Set<string>();
  const changes: (string | undefined)[] = [];
  const eve = buildStore("Eve", { hub });
  await eve.store.ready();
  const eveId = identityOf(eve);
  const kim = buildStore("Kim", {
    hub,
    deps: {
      isFriend: (identity: string) => identity === eveId,
      isBlocked: (identity: string) => blocked.has(identity),
      onChanged: ({ cause }) => changes.push(cause),
    },
  });
  await kim.store.ready();
  blocked.add(eveId);
  const [, made] = await eve.store.createFolder("You can't hide");
  const [error] = await eve.store.offerAlbum(made?.folder.id ?? "", identityOf(kim), "reader");
  const shown = await kim.store.folders();
  blocked.clear();
  const afterUnblock = await kim.store.folders();
  await eve.store.close();
  await kim.store.close();
  expect([error, shown.offers, changes.includes("offer")]).toEqual([null, [], false]);
  expect(afterUnblock.offers.map(({ albumName }) => albumName)).toEqual(["You can't hide"]);
}, 60_000);

/** Anna (Admin) and Ben (a Collaborator on "Trip"). Anna's blocks are a Set the test edits. */
async function scene() {
  const hub = createFakeHub();
  const blocked = new Set<string>();
  const changes: Change[] = [];
  const anna = buildStore("Anna", {
    hub,
    deps: {
      isBlocked: (identity: string) => blocked.has(identity),
      onChanged: (change) => changes.push({ cause: change.cause, folderId: change.folderId }),
    },
  });
  const ben = buildStore("Ben", { hub });
  await anna.store.ready();
  await ben.store.ready();
  const created = await anna.store.createFolder("Trip");
  const folder = created[1]?.folder;
  if (!folder) throw new Error("createFolder returned no folder");
  await joinAsMember(anna.store, folder.id, ben.store, folder.shareKey);
  await until(async () => {
    const members = (await anna.store.status()).members;
    return (
      members.length === 2 && members.every((member: { identity?: string }) => member.identity)
    );
  });
  async function close(): Promise<void> {
    await anna.store.close();
    await ben.store.close();
  }
  return {
    hub,
    blocked,
    changes,
    anna,
    ben,
    folderId: folder.id,
    shareKey: folder.shareKey,
    benId: identityOf(ben),
    close,
  };
}

type Scene = Awaited<ReturnType<typeof scene>>;

async function listedIds(s: Scene): Promise<string[]> {
  return (await s.anna.store.list()).map((photo) => photo.id);
}

/** Ben adds a photo to the shared album; returns its id once Anna lists it. */
async function benAddsPhoto(s: Scene, name: string): Promise<string> {
  let benFolderId = "";
  await until(async () => {
    const folders = (await s.ben.store.folders()).folders;
    benFolderId = folders.find((f) => f.shareKey === s.shareKey)?.id ?? "";
    return benFolderId !== "";
  });
  const [err, photo] = await s.ben.store.addBytes(name, PNG, benFolderId);
  expect(err).toBeNull();
  if (!photo) throw new Error("Ben could not add the photo");
  await until(async () => (await listedIds(s)).includes(photo.id));
  return photo.id;
}

describe("a blocked person's photos", () => {
  it("never hides the Admin's own photos, even when the own identity reports blocked", async () => {
    const s = await scene();
    const [err, own] = await s.anna.store.addBytes("anna.png", PNG, s.folderId);
    expect(err).toBeNull();
    if (!own) throw new Error("Anna could not add the photo");
    s.blocked.add(identityOf(s.anna));
    expect(await listedIds(s)).toContain(own.id);
    await s.close();
  });

  it("hides a member's photo from the Admin's list while the member is blocked", async () => {
    const s = await scene();
    const benPhoto = await benAddsPhoto(s, "ben.png");
    s.blocked.add(s.benId);
    expect(await listedIds(s)).not.toContain(benPhoto);
    expect((await s.anna.store.list({ all: true })).map((photo) => photo.id)).not.toContain(
      benPhoto,
    );
    await s.close();
  });

  it("shows the member's photo again after unblock and blocksChanged", async () => {
    const s = await scene();
    const benPhoto = await benAddsPhoto(s, "ben.png");
    s.blocked.add(s.benId);
    expect(await listedIds(s)).not.toContain(benPhoto);
    s.blocked.delete(s.benId);
    s.anna.store.blocksChanged();
    await until(async () => (await listedIds(s)).includes(benPhoto));
    expect(await listedIds(s)).toContain(benPhoto);
    await s.close();
  });

  it("gives no url for a blocked member's photo until unblocked", async () => {
    // No spy seam on the drive fetch: assert the observable effect, no served url.
    const s = await scene();
    const benPhoto = await benAddsPhoto(s, "ben.png");
    const urlOf = async () =>
      (await s.anna.store.list()).find((photo) => photo.id === benPhoto)?.url;
    expect(await urlOf()).toBeDefined();
    s.blocked.add(s.benId);
    expect(await urlOf()).toBeUndefined();
    s.blocked.delete(s.benId);
    s.anna.store.blocksChanged();
    await until(async () => (await urlOf()) !== undefined);
    expect(await urlOf()).toBeDefined();
    await s.close();
  });

  it("fires onChanged with cause 'blocks' for each album", async () => {
    const s = await scene();
    s.changes.length = 0;
    s.anna.store.blocksChanged();
    expect(s.changes).toContainEqual({ cause: "blocks", folderId: s.folderId });
    await s.close();
  });
});

describe("a blocked person's ask", () => {
  it("is declined and not listed in requests", async () => {
    const hub = createFakeHub();
    const blocked = new Set<string>();
    const anna = buildStore("Anna", { hub, deps: { isBlocked: (id) => blocked.has(id) } });
    const cara = buildStore("Cara", { hub });
    await anna.store.ready();
    await cara.store.ready();
    const created = await anna.store.createFolder("Trip");
    const invite = created[1]?.folder.invite;
    if (!invite) throw new Error("createFolder returned no invite");
    const owner = identityOf(anna);
    blocked.add(identityOf(cara));
    await cara.store.ask({ code: invite.code, owner });
    const phone = peerPhone(hub, { identityKey: identityOf(cara) });
    phone.meet(anna.deps.drives.discoveryKeyOf(owner));
    await until(() => phone.events.some((event) => event.type === "identified"));
    await new Promise((resolve) => setTimeout(resolve, 200));
    const { requests, declined } = await anna.store.requests();
    expect(requests).toHaveLength(0);
    expect(declined, "nobody was declined by a person").toEqual([]);
    const isAnswered = async () => (await cara.store.folders()).asks[0]?.status === "declined";
    await until(isAnswered);
    expect(await isAnswered()).toBe(true);
    blocked.clear();
    expect((await anna.store.requests()).declined).toEqual([]);
    await anna.store.close();
    await cara.store.close();
  });

  it.each([{ isInvitedAgain: false }, { isInvitedAgain: true }])(
    "an invite from before a block lets nobody in, also after the unblock, invited again: $isInvitedAgain",
    async ({ isInvitedAgain }) => {
      const hub = createFakeHub();
      const blocked = new Set<string>();
      const anna = buildStore("Anna", { hub, deps: { isBlocked: (id) => blocked.has(id) } });
      const cara = buildStore("Cara", { hub, deps: { isFriend: () => true } });
      await anna.store.ready();
      await cara.store.ready();
      const created = await anna.store.createFolder("Trip");
      const folder = created[1]?.folder;
      if (!folder) throw new Error("createFolder returned no folder");
      expect(await anna.store.offerAlbum(folder.id, identityOf(cara))).toEqual([
        null,
        { ok: true },
      ]);
      await until(async () => (await cara.store.folders()).offers.length === 1);
      blocked.add(identityOf(cara));
      const [card] = (await cara.store.folders()).offers;
      expect((await cara.store.joinOffer(card.code, card.owner))[0]).toBeNull();
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect((await anna.store.status()).members).toHaveLength(1);
      expect((await anna.store.requests()).requests).toHaveLength(0);
      // Cara sees what she sees while Anna's phone is off.
      const waits = { asks: [], offers: [{ ...card, asked: true }] };
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(await cara.store.folders()).toMatchObject(waits);
      expect((await cara.store.cancelAsk(card.code))[0]).toBeNull();
      expect((await cara.store.folders()).offers).toEqual([card]);
      expect((await cara.store.joinOffer(card.code, card.owner))[0]).toBeNull();
      expect((await anna.store.requests()).requests).toEqual([]);
      await anna.store.blockEnding({ identity: identityOf(cara) });
      blocked.clear();
      anna.store.blocksChanged();
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect((await anna.store.status()).members).toHaveLength(1);
      if (isInvitedAgain) {
        const again = await anna.store.offerAlbum(folder.id, identityOf(cara));
        expect(again).toEqual([null, { ok: true }]);
      } else {
        expect((await cara.store.cancelAsk(card.code))[0]).toBeNull();
        expect((await cara.store.joinOffer(card.code, card.owner))[0]).toBeNull();
        const asks = async () => (await anna.store.requests()).requests;
        await until(async () => (await asks()).length === 1, { ms: 10_000 });
        const [{ requesterKey = "" } = {}] = await asks();
        expect((await cara.store.folders()).folders).toEqual([]);
        const shown = { askedBy: identityOf(cara) };
        const [error] = await anna.store.respond(folder.id, requesterKey, true, "member", shown);
        expect(error).toBeNull();
      }
      await until(async () => (await cara.store.folders()).folders.length === 1, { ms: 10_000 });
      expect((await cara.store.folders()).folders.map(({ name }) => name)).toEqual(["Trip"]);
      await anna.store.close();
      await cara.store.close();
    },
    60_000,
  );
});
