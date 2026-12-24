/**
 * Declined friend invites on fakes: the friend's `declineOffer`, the Admin's
 * `clearDeclinedFriend` and what a restart keeps. The two phones talking is in
 * `p2p-scenarios.ts`.
 */
import {
  addFakeNode,
  createFakeHub,
  setFakeNodeConnected,
  type FakeHub,
} from "./fakes/fake-world.ts";
import { describe, it, expect } from "vite-plus/test";
import { join } from "node:path";
import { createPhotoStore } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import {
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
  type FakeStoreDeps,
} from "./fakes/fake-store-deps.ts";

const ADMIN = "a".repeat(64);
const CODE = "c".repeat(64);
const OTHER_CODE = "d".repeat(64);
const FRIEND = "f".repeat(64);
const OTHER_FRIEND = "e".repeat(64);

function savedOffer(code: string) {
  return { code, owner: ADMIN, albumName: "Trip", ownerName: "Ada" };
}

/** A phone whose saved state holds an invite from ADMIN, and optionally a waiting join for it. */
async function friendPhone(options: { waitingAsk?: boolean; asks?: unknown[] } = {}) {
  const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Ben" });
  const first = createPhotoStore(deps);
  await first.ready();
  await first.setName("Ben");
  await first.close();
  const file = join(deps.storageDir, "justus.json");
  const saved = JSON.parse(deps.fs.readFileSync(file, "utf8"));
  saved.offers = [savedOffer(CODE), savedOffer(OTHER_CODE)];
  if (options.waitingAsk) {
    saved.asks = [{ code: CODE, owner: ADMIN, status: "waiting", askedAt: 1 }];
  }
  if (options.asks) saved.asks = options.asks;
  deps.fs.writeFileSync(file, JSON.stringify(saved));
  const changes: unknown[] = [];
  const store = createPhotoStore({
    ...restarted(deps),
    onChanged: (change) => changes.push(change),
  });
  await store.ready();
  return { deps, store, file, changes };
}

describe("declining a friend's invite", () => {
  it("drops that invite only and answers ok", async () => {
    const { store, changes } = await friendPhone();
    const before = changes.length;
    expect(await store.declineOffer(CODE, ADMIN)).toEqual([null, { ok: true }]);
    expect(changes.slice(before)).toContainEqual({ cause: "offer" });
    expect((await store.folders()).offers.map((o) => o.code)).toEqual([OTHER_CODE]);
    await store.close();
  });

  it("keeps the decline across a restart and nothing else", async () => {
    const { deps, store, file } = await friendPhone();
    await store.declineOffer(CODE, ADMIN);
    await store.close();
    expect(JSON.parse(deps.fs.readFileSync(file, "utf8")).declinedOffers).toEqual([
      { code: CODE, owner: ADMIN },
    ]);
    deps.fs.writeFileSync(
      file,
      JSON.stringify({
        ...JSON.parse(deps.fs.readFileSync(file, "utf8")),
        declinedOffers: [
          { code: CODE, owner: ADMIN },
          { code: "nope", owner: ADMIN },
          { code: CODE, owner: "nope" },
          "garbage",
          JSON.parse("null"),
        ],
      }),
    );
    const reopened = createPhotoStore(restarted(deps));
    await reopened.ready();
    await reopened.declineOffer(OTHER_CODE, ADMIN);
    await reopened.close();
    expect(JSON.parse(deps.fs.readFileSync(file, "utf8")).declinedOffers).toEqual([
      { code: CODE, owner: ADMIN },
      { code: OTHER_CODE, owner: ADMIN },
    ]);
  });

  it("an invite no longer held is OFFER_GONE", async () => {
    const { store } = await friendPhone();
    await store.declineOffer(CODE, ADMIN);
    const [error] = await store.declineOffer(CODE, ADMIN);
    expect(error?.code).toBe("justus.photos/offer-gone");
    const [wrongOwner] = await store.declineOffer(OTHER_CODE, FRIEND);
    expect(wrongOwner?.code).toBe("justus.photos/offer-gone");
    await store.close();
  });

  it("answers only once the phone has started, when asked before that", async () => {
    const { deps, store } = await friendPhone();
    await store.close();
    const slow = restarted(deps);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const openOwn = slow.drives.openOwn.bind(slow.drives);
    slow.drives.openOwn = async (...args: Parameters<DriveStore["openOwn"]>) => {
      await gate;
      return openOwn(...args);
    };
    const starting = createPhotoStore(slow);
    const ready = starting.ready();
    let answered = false;
    const answer = starting.declineOffer(CODE, ADMIN).finally(() => (answered = true));
    await sleep(100);
    expect(answered).toBe(false);
    release();
    const [error] = await answer;
    expect(error?.code).toBeUndefined();
    await ready;
    await starting.close();
  });

  it("leaves a request whose link is off as it was", async () => {
    const ask = { code: CODE, owner: ADMIN, status: "linkOff", askedAt: 1 };
    const { deps, store, file } = await friendPhone({ asks: [ask] });
    await store.declineOffer(CODE, ADMIN);
    await store.close();
    const [kept] = JSON.parse(deps.fs.readFileSync(file, "utf8")).asks;
    expect(kept.status).toBe("linkOff");
    expect(kept.closed).toBeUndefined();
  });

  it("cancels a Join that timed out, so the Admin gets no request", async () => {
    const { deps, store, file } = await friendPhone({ waitingAsk: true });
    expect(JSON.parse(deps.fs.readFileSync(file, "utf8")).asks).toHaveLength(1);
    await store.declineOffer(CODE, ADMIN);
    await store.close();
    expect(JSON.parse(deps.fs.readFileSync(file, "utf8")).asks).toEqual([]);
  });
});

type Saved = {
  folders: Record<string, unknown>[];
  offers: { code: string; owner: string }[];
  declinedOffers: { code: string; owner: string }[];
};

function savedState(deps: FakeStoreDeps): Saved {
  return JSON.parse(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
}

function phoneOn(hub: FakeHub, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({ hub, node, deviceName });
  return { deps, store: createPhotoStore(deps) };
}

type Phone = ReturnType<typeof phoneOn>;

type Connections = { connections: { identityKey: string | null }[] };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function identityOf(phone: Phone): string {
  return (phone.store.debugState() as { identityDrive: string }).identityDrive;
}

/** Ben holds Ada's friend invite to Trip. */
async function invitedPair() {
  const hub = createFakeHub();
  const ada = phoneOn(hub, "Ada");
  const ben = phoneOn(hub, "Ben");
  await ada.store.ready();
  const adaIdentity = identityOf(ada);
  Object.assign(ben.deps, { isFriend: (id: string) => id === adaIdentity });
  await ben.store.ready();
  const benIdentity = identityOf(ben);
  const folderId = (await createAlbum(ada.store, "Trip")).id;
  expect((await ada.store.offerAlbum(folderId, benIdentity))[0]).toBeNull();
  await expect.poll(async () => (await ben.store.folders()).offers.length).toBe(1);
  const [offer] = (await ben.store.folders()).offers;
  if (!offer) throw new Error("no invite held");
  return { ada, ben, benIdentity, folderId, code: offer.code, owner: offer.owner };
}

async function createAlbum(store: ReturnType<typeof createPhotoStore>, name: string) {
  const [error, created] = await store.createFolder(name);
  if (error) throw error;
  return created.folder;
}

it("invites a friend whose phone is on, however many others are asked at the same time", async () => {
  const { ada, ben, benIdentity } = await invitedPair();
  Object.assign(ada.deps, { offerReachMs: 3_000 });
  const album = await createAlbum(ada.store, "Hytta");
  const away = Array.from({ length: 24 }, (_, n) => n.toString(16).padStart(64, "0"));
  const asked = [benIdentity, ...away].map((identity) => ada.store.offerAlbum(album.id, identity));
  const [toBen] = await Promise.all(asked);
  expect(toBen).toEqual([null, { ok: true }]);
  const [card] = (await ben.store.folders()).offers.filter((offer) => offer.albumName === "Hytta");
  if (!card) throw new Error("Ben holds no invite to Hytta");
  expect((await ben.store.joinOffer(card.code, card.owner))[0]).toBeNull();
  // Joining from the invite lets Ben in at once, without the Admin saying yes.
  await expect
    .poll(async () => (await ben.store.folders()).folders.map((f) => f.name), { timeout: 5_000 })
    .toEqual(["Hytta"]);
  await ada.store.close();
  await ben.store.close();
});

interface TwoPhones {
  ada: Phone;
  ben: Phone;
}

/** Ada invites Ben to a new album and he taps Join. */
async function joinNewAlbum(name: string, options: TwoPhones): Promise<void> {
  const { ada, ben } = options;
  const album = await createAlbum(ada.store, name);
  expect((await ada.store.offerAlbum(album.id, identityOf(ben)))[0]).toBeNull();
  const [card] = (await ben.store.folders()).offers.filter((offer) => offer.albumName === name);
  if (!card) throw new Error(`Ben holds no invite to ${name}`);
  expect((await ben.store.joinOffer(card.code, card.owner))[0]).toBeNull();
}

it("lets a friend in who taps Join just as the Admin's phone stops looking for an earlier invite", async () => {
  // Ben leaves the invite to Trip open, so Ada's phone looks for his answer five times, a second apart.
  const { ada, ben } = await invitedPair();
  await joinNewAlbum("Hytta", { ada, ben });
  // The last look was at 4 s, and it ends at 5 s.
  await sleep(4_400);
  await joinNewAlbum("Lisbon", { ada, ben });
  await expect
    .poll(async () => (await ben.store.folders()).folders.map((f) => f.name), { timeout: 6_000 })
    .toEqual(["Hytta", "Lisbon"]);
  await ada.store.close();
  await ben.store.close();
}, 20_000);

/** The first album a phone lists. */
async function firstAlbum(phone: Phone) {
  const [album] = (await phone.store.folders()).folders;
  if (!album) throw new Error("no album listed");
  return album;
}

/** The first album in a saved state. */
function firstSaved(saved: Saved): Record<string, unknown> {
  const [album] = saved.folders;
  if (!album) throw new Error("no album saved");
  return album;
}

/** Closes the phone, edits what it saved, and starts it again. */
async function reopenWith(phone: Phone, edit: (saved: Saved) => void): Promise<unknown[]> {
  await phone.store.close();
  const saved = savedState(phone.deps);
  edit(saved);
  phone.deps.fs.writeFileSync(join(phone.deps.storageDir, "justus.json"), JSON.stringify(saved));
  const changes: unknown[] = [];
  phone.store = createPhotoStore({
    ...restarted(phone.deps),
    onChanged: (change) => changes.push(change),
  });
  await phone.store.ready();
  return changes;
}

/** Ada invites Ben to one more album, so the two restarted phones are connected again. */
async function reconnect(ada: Phone, benIdentity: string): Promise<void> {
  const other = (await createAlbum(ada.store, "Other")).id;
  expect(await ada.store.offerAlbum(other, benIdentity)).toEqual([null, { ok: true }]);
}

/** Ben says no and waits until Ada's phone has answered, which empties his kept record of her. */
async function declineAndHear(ben: Phone, offer: { code: string; owner: string }): Promise<void> {
  expect((await ben.store.declineOffer(offer.code, offer.owner))[0]).toBeNull();
  await expect
    .poll(() =>
      savedState(ben.deps).declinedOffers.filter(
        (kept) => kept.owner === offer.owner && kept.code === offer.code,
      ),
    )
    .toEqual([]);
}

describe("the Admin's answer", () => {
  it("drops only the record for that code and Admin from the friend's saved state", async () => {
    const { ada, ben, benIdentity, code, owner } = await invitedPair();
    await reopenWith(ben, (saved) => {
      saved.declinedOffers = [
        { code, owner: OTHER_FRIEND },
        { code: OTHER_CODE, owner },
      ];
    });
    await reconnect(ada, benIdentity);
    await declineAndHear(ben, { code, owner });
    expect(savedState(ben.deps).declinedOffers).toEqual([
      { code, owner: OTHER_FRIEND },
      { code: OTHER_CODE, owner },
    ]);
    await ada.store.close();
    await ben.store.close();
  });

  it("a No for a code the Admin did not invite with changes nothing, and is still answered", async () => {
    const { ada, ben, benIdentity, owner } = await invitedPair();
    await reopenWith(ben, (saved) => {
      saved.offers.push({ ...savedOffer(OTHER_CODE), owner: saved.offers[0]?.owner ?? ADMIN });
    });
    await reconnect(ada, benIdentity);
    await declineAndHear(ben, { code: OTHER_CODE, owner });
    const album = await firstAlbum(ada);
    expect(album.declinedFriends).toBeUndefined();
    expect(album.invitedFriends?.map((friend: { identity: string }) => friend.identity)).toEqual([
      benIdentity,
    ]);
    await ada.store.close();
    await ben.store.close();
  });

  it("a No for the older code the Admin still holds the invite under is listed", async () => {
    const { ada, ben, benIdentity, folderId, owner } = await invitedPair();
    const changes = await reopenWith(ada, (saved) => {
      firstSaved(saved).heldAsks = { [benIdentity]: OTHER_CODE };
    });
    await reopenWith(ben, (saved) => {
      saved.offers.push({ ...savedOffer(OTHER_CODE), owner: saved.offers[0]?.owner ?? ADMIN });
    });
    await reconnect(ada, benIdentity);
    await declineAndHear(ben, { code: OTHER_CODE, owner });
    const album = await firstAlbum(ada);
    expect(album.declinedFriends).toEqual([benIdentity]);
    expect(album.invitedFriends).toBeUndefined();
    const saved = firstSaved(savedState(ada.deps));
    expect(saved.declinedFriends).toEqual([benIdentity]);
    expect(saved.heldAsks).toBeUndefined();
    expect(saved.invited).toBeUndefined();
    expect(saved.invitedRoles).toBeUndefined();
    expect(changes).toContainEqual({ cause: "offer", folderId });
    await ada.store.close();
    await ben.store.close();
  });

  it("a No to an invite that only waits is listed", async () => {
    const { ada, ben, benIdentity, code, owner } = await invitedPair();
    await reopenWith(ben, (saved) => {
      saved.offers = [];
      saved.declinedOffers = [{ code, owner }];
    });
    await reopenWith(ada, (saved) => {
      firstSaved(saved).invited = [];
      firstSaved(saved).offerOwed = { [benIdentity]: Date.now() };
    });
    // Longer than the pause before an invite without an answer is sent again.
    await expect
      .poll(async () => (await firstAlbum(ada)).declinedFriends, { timeout: 10_000 })
      .toEqual([benIdentity]);
    expect((await firstAlbum(ada)).waitingFor).toBeUndefined();
    await ada.store.close();
    await ben.store.close();
  });

  it("a No that arrives while the Admin's phone is still opening its albums is listed", async () => {
    const { ada, ben, benIdentity, code, owner } = await invitedPair();
    const adaIdentity = identityOf(ada);
    await reopenWith(ben, (saved) => {
      saved.offers.push({ ...savedOffer(OTHER_CODE), owner: saved.offers[0]?.owner ?? ADMIN });
    });
    await ada.store.close();
    const deps = restarted(ada.deps);
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const open = deps.drives.open.bind(deps.drives);
    let held = 0;
    deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      // The friend's own drive opens, so the Admin's phone can prove who is talking.
      if (!JSON.stringify(args).includes(benIdentity)) {
        held += 1;
        await gate;
      }
      return open(...args);
    };
    ada.store = createPhotoStore(deps);
    const ready = ada.store.ready();
    await expect.poll(() => held).toBeGreaterThan(0);
    // Asking to join the other invite is what connects the two phones here.
    expect((await ben.store.joinOffer(OTHER_CODE, owner))[0]).toBeNull();
    await expect
      .poll(() => JSON.stringify((ben.store.debugState() as Connections).connections))
      .toContain(adaIdentity);
    expect((await ben.store.declineOffer(code, owner))[0]).toBeNull();
    await sleep(200);
    release();
    await ready;
    await expect
      .poll(async () => (await firstAlbum(ada)).declinedFriends, { timeout: 10_000 })
      .toEqual([benIdentity]);
    await ada.store.close();
    await ben.store.close();
  });

  it("inviting again takes the friend off the declined list", async () => {
    const { ada, ben, benIdentity, folderId } = await invitedPair();
    await reopenWith(ada, (saved) => {
      firstSaved(saved).declinedFriends = [benIdentity];
    });
    expect(await ada.store.offerAlbum(folderId, benIdentity)).toEqual([null, { ok: true }]);
    expect((await firstAlbum(ada)).declinedFriends).toBeUndefined();
    await ada.store.close();
    await ben.store.close();
  });

  it("an invite that has to wait takes the friend off the declined list too", async () => {
    const { ada, ben, benIdentity, folderId } = await invitedPair();
    await ben.store.close();
    Object.assign(ada.deps, { offerReachMs: 100 });
    await reopenWith(ada, (saved) => {
      firstSaved(saved).declinedFriends = [benIdentity];
    });
    expect(await ada.store.offerAlbum(folderId, benIdentity)).toEqual([
      null,
      { ok: true, waiting: true },
    ]);
    expect((await firstAlbum(ada)).declinedFriends).toBeUndefined();
    await ada.store.close();
  });

  it("an invite again after a No the Admin never heard is declined at once", async () => {
    const { ada, ben, benIdentity, folderId, code, owner } = await invitedPair();
    await reopenWith(ben, (saved) => {
      saved.offers = [];
      saved.declinedOffers = [{ code, owner }];
    });
    expect((await ada.store.takeBackOffer(folderId, benIdentity))[0]).toBeNull();
    expect(await ada.store.offerAlbum(folderId, benIdentity)).toEqual([null, { ok: true }]);
    const album = await firstAlbum(ada);
    expect(album.declinedFriends).toEqual([benIdentity]);
    expect(album.invitedFriends).toBeUndefined();
    expect((await ben.store.folders()).offers).toEqual([]);
    await ada.store.close();
    await ben.store.close();
  });

  it("a No kept for another code or another Admin does not hide an invite", async () => {
    const { ada, ben, benIdentity, folderId, code, owner } = await invitedPair();
    await reopenWith(ben, (saved) => {
      saved.offers = [];
      saved.declinedOffers = [
        { code: OTHER_CODE, owner },
        { code, owner: OTHER_FRIEND },
      ];
    });
    expect(await ada.store.offerAlbum(folderId, benIdentity)).toEqual([null, { ok: true }]);
    await expect.poll(async () => (await ben.store.folders()).offers.length).toBe(1);
    expect((await firstAlbum(ada)).declinedFriends).toBeUndefined();
    await ada.store.close();
    await ben.store.close();
  });

  it("a No from a friend with no invite to that album lists nobody", async () => {
    const { ada, ben, benIdentity, code, owner } = await invitedPair();
    await reopenWith(ada, (saved) => {
      firstSaved(saved).invited = [];
    });
    await reconnect(ada, benIdentity);
    await declineAndHear(ben, { code, owner });
    expect((await firstAlbum(ada)).declinedFriends).toBeUndefined();
    await ada.store.close();
    await ben.store.close();
  });

  it("a phone that has written the handover lists nobody", async () => {
    const { ada, ben, benIdentity, code, owner } = await invitedPair();
    await reopenWith(ada, (saved) => {
      firstSaved(saved).handover = {
        to: { key: FRIEND, identity: FRIEND, name: "Cy" },
        at: 1,
        written: true,
        chains: {},
      };
    });
    await reconnect(ada, benIdentity);
    await declineAndHear(ben, { code, owner });
    const state = firstSaved(savedState(ada.deps));
    expect(state.declinedFriends).toBeUndefined();
    expect(state.invited).toEqual([benIdentity]);
    await ada.store.close();
    await ben.store.close();
  });

  it("a phone that is no longer the Admin lists nobody and shows no declined list", async () => {
    const { ada, ben, benIdentity, code, owner } = await invitedPair();
    await reopenWith(ada, (saved) => {
      firstSaved(saved).role = "reader";
      firstSaved(saved).declinedFriends = [OTHER_FRIEND];
    });
    await reconnect(ada, benIdentity);
    await declineAndHear(ben, { code, owner });
    expect((await firstAlbum(ada)).declinedFriends).toBeUndefined();
    const state = firstSaved(savedState(ada.deps));
    expect(state.declinedFriends).toEqual([OTHER_FRIEND]);
    expect(state.invited).toEqual([benIdentity]);
    await ada.store.close();
    await ben.store.close();
  });
});

describe("the Admin's declined list", () => {
  async function admin() {
    const deps = fakeStoreDeps({ hub: createFakeHub(), deviceName: "Ada" });
    const store = createPhotoStore(deps);
    await store.ready();
    const folderId = (await createAlbum(store, "Trip")).id;
    await store.close();
    const file = join(deps.storageDir, "justus.json");
    const saved = JSON.parse(deps.fs.readFileSync(file, "utf8"));
    saved.folders[0].declinedFriends = [FRIEND, OTHER_FRIEND, "not-a-key"];
    deps.fs.writeFileSync(file, JSON.stringify(saved));
    const changes: unknown[] = [];
    const reopened = createPhotoStore({
      ...restarted(deps),
      onChanged: (change) => changes.push(change),
    });
    await reopened.ready();
    return { deps, store: reopened, folderId, changes };
  }

  it("a restart keeps the keys and drops garbage", async () => {
    const { store } = await admin();
    expect((await store.folders()).folders[0].declinedFriends).toEqual([FRIEND, OTHER_FRIEND]);
    await store.close();
  });

  it("clearing removes one friend, and clearing again is ok", async () => {
    const { deps, store, folderId } = await admin();
    expect(await store.clearDeclinedFriend(folderId, FRIEND)).toEqual([null, { ok: true }]);
    expect((await store.folders()).folders[0].declinedFriends).toEqual([OTHER_FRIEND]);
    expect(await store.clearDeclinedFriend(folderId, FRIEND)).toEqual([null, { ok: true }]);
    expect(firstSaved(savedState(deps)).declinedFriends).toEqual([OTHER_FRIEND]);
    await store.clearDeclinedFriend(folderId, OTHER_FRIEND);
    expect((await store.folders()).folders[0].declinedFriends).toBeUndefined();
    await store.close();
  });

  it("clears once the albums are open, when asked before that", async () => {
    const { deps, store, folderId } = await admin();
    await store.close();
    const starting = createPhotoStore(restarted(deps));
    const ready = starting.ready();
    expect(await starting.clearDeclinedFriend(folderId, FRIEND)).toEqual([null, { ok: true }]);
    await ready;
    await starting.close();
  });

  it("clearing someone not on the list reports no change", async () => {
    const { store, folderId, changes } = await admin();
    const before = changes.length;
    expect(await store.clearDeclinedFriend(folderId, "b".repeat(64))).toEqual([null, { ok: true }]);
    expect(changes.slice(before)).toEqual([]);
    await store.clearDeclinedFriend(folderId, FRIEND);
    expect(changes.slice(before)).toContainEqual({ cause: "offer", folderId });
    await store.close();
  });

  it("an unknown album is FOLDER_NOT_FOUND", async () => {
    const { store } = await admin();
    const [error] = await store.clearDeclinedFriend("missing", FRIEND);
    expect(error?.code).toBe("justus.photos/folder-not-found");
    await store.close();
  });

  it("a non-Admin album is NOT_CREATOR and shows no declined list", async () => {
    const hub = createFakeHub();
    const owner = createPhotoStore(fakeStoreDeps({ hub, deviceName: "Ada" }));
    await owner.ready();
    const album = await createAlbum(owner, "Trip");
    const reader = createPhotoStore(fakeStoreDeps({ hub, deviceName: "Reader" }));
    await reader.ready();
    await joinThroughAsk(owner, album.id, reader, album.shareKey);
    const readerFolder = (await reader.folders()).folders.find(
      (f) => f.shareKey === album.shareKey,
    )!;
    const [error] = await reader.clearDeclinedFriend(readerFolder.id, FRIEND);
    expect(error?.code).toBe("justus.photos/not-creator");
    await owner.close();
    await reader.close();
  });
});
