/** Somebody accepted while their phone was off and then blocked does not get in: not by a note, not after a restart, and not after an unblock without a new yes. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { PhotoError } from "../src/photo-error.ts";
import { restarted } from "./fakes/fake-store-deps.ts";
import {
  acceptAsk,
  askThroughNewLink,
  block,
  changeSaved,
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
  expectRemoved,
  type Phone,
  photosOn,
  savedAlbum,
  turnOff,
  turnOn,
  unblock,
} from "./fakes/limited-phone.ts";
import { setFakeNodeConnected } from "./fakes/fake-world.ts";

const PATIENT = { timeout: 20_000 };

function answerTo(identity: string, admin: Phone): string | undefined {
  return savedAlbum(admin.deps).answers?.[identity];
}

/** The "in" notes this phone hands out from now on, by whom they are about. */
function notesSaidIn(phone: Phone): string[] {
  const said: string[] = [];
  const { network } = phone.deps;
  const send = network.sendAnswer.bind(network);
  network.sendAnswer = (...args: Parameters<typeof send>) => {
    const { kind, note } = args[1] as { kind?: string; note?: string };
    const parsed = kind === "membershipNote" ? JSON.parse(note ?? "{}") : {};
    if (parsed.state === "in") said.push(parsed.identity);
    return send(...args);
  };
  return said;
}

function reconnect({ hub, node }: Phone): void {
  setFakeNodeConnected({ hub, node, connected: false });
  setFakeNodeConnected({ hub, node, connected: true });
}

/** Ada removed Dora, and accepted her again while her phone was off. */
async function doraAcceptedAgain() {
  const album = await doraInAdasAlbum();
  const { ada, id, doraKey, doraId } = album;
  const inNote = () => savedAlbum(album.dora.deps).notes?.[doraId]?.state;
  await expect.poll(inNote, PATIENT).toBe("in");
  // Met again, she shows Ada the note of the first yes. It says nothing about the second one.
  await turnOff(album.dora);
  const dora = await turnOn(album.dora, { devices: true });
  const said = notesSaidIn(dora);
  reconnect(dora);
  await expect.poll(() => said, PATIENT).toContain(doraId);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  await expect.poll(async () => (await ada.store.requests()).requests.length, PATIENT).toBe(1);
  await turnOff(dora);
  await acceptAsk(ada, { albumId: id });
  // The yes is signed, and only waits for her phone.
  await expect.poll(() => savedAlbum(ada.deps).notes?.[doraId]?.state, PATIENT).toBe("in");
  return { ...album, dora };
}

async function addPhoto(admin: Phone, options: { albumId: string }): Promise<void> {
  const file = join(admin.deps.cacheDir, "new.jpg");
  admin.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
  expect((await admin.store.add(file, "after-block.jpg", options.albumId))[0]).toBeNull();
}

it.each([{ isRestarted: false }, { isRestarted: true }])(
  "somebody removed, accepted again and then blocked stays out, restarted: $isRestarted",
  async ({ isRestarted }) => {
    const { ada, dora, id, doraId } = await doraAcceptedAgain();
    let admin = ada;
    if (isRestarted) {
      // Blocked by a version that did not end the yes: only the start can.
      ada.deps.isBlocked = (identity) => identity === doraId;
      await turnOff(ada);
      admin = await turnOn(ada, { devices: true });
      admin.deps.isBlocked = (identity) => identity === doraId;
    } else block(ada, { identity: doraId });
    const said = notesSaidIn(admin);
    await addPhoto(admin, { albumId: id });
    const back = await turnOn(dora, { devices: true });
    await expect.poll(() => savedAlbum(admin.deps).notes?.[doraId]?.state, PATIENT).toBe("out");
    // Dora's phone hears the "out" of this block: a yes would have come before it.
    await expect
      .poll(() => savedAlbum(back.deps).notes?.[doraId]?.counter, PATIENT)
      .toBe(savedAlbum(admin.deps).notes?.[doraId]?.counter);
    await expectRemoved(back);
    expect(await photosOn(back)).toEqual([]);
    expect(said).not.toContain(doraId);
    await Promise.all([admin.store.close(), back.store.close()]);
  },
  60_000,
);

it("control: without a block, somebody accepted again comes back", async () => {
  const { ada, dora, id } = await doraAcceptedAgain();
  await addPhoto(ada, { albumId: id });
  const back = await turnOn(dora, { devices: true });
  await expectInAlbum(back);
  await expect.poll(() => photosOn(back), PATIENT).toEqual(["after-block.jpg"]);
  await Promise.all([ada.store.close(), back.store.close()]);
}, 60_000);

async function doraIsIn() {
  const { ada, dora, doraId, doraKey } = await doraInAdasAlbum();
  return { ada, who: dora, id: doraId, key: doraKey };
}

/** Eve collected the yes: a Viewer. */
async function eveCameIn() {
  const { ada, eve, eveId, eveKey } = await eveAccepted();
  const admin = await turnOn(ada, { devices: true });
  const who = await turnOn(eve, { devices: true });
  await expectInAlbum(who);
  return { ada: admin, who, id: eveId, key: eveKey };
}

/** Ada accepted Eve while her phone was off, blocked her, and the page asked for the requests at once. */
async function eveBlocked() {
  const { ada, eve, eveId, id } = await eveAccepted();
  const admin = await turnOn(ada, { devices: true });
  const asks = async () => (await admin.store.requests()).requests;
  block(admin, { identity: eveId });
  expect(await asks()).toEqual([]);
  // Only her own phone can tell that she did not come: the ask Ada's phone has can be an old copy.
  await expect.poll(() => unsureOn(admin), PATIENT).toEqual([eveId]);
  expect(await asks()).toEqual([]);
  return { admin, eve, eveId, id, asks };
}

it("after an unblock the old yes and the old ask are over, and a new ask can be answered", async () => {
  const { admin, eve, eveId, id, asks } = await eveBlocked();
  const code = savedAlbum(admin.deps).invite?.code ?? "";
  await unblock(admin, { identity: eveId });
  const back = await turnOn(eve, { devices: true });
  const askOnEve = async () => (await back.store.folders()).asks.map(({ status }) => status);
  await expect.poll(askOnEve, PATIENT).toEqual(["declined"]);
  expect(await asks()).toEqual([]);
  expect((await back.store.folders()).folders).toEqual([]);
  await back.store.ask({ code, owner: admin.store.identity() ?? "" });
  await acceptAsk(admin, { albumId: id });
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 60_000);

it("after an unblock they can ask through a new link", async () => {
  const { admin, eve, eveId, id } = await eveBlocked();
  await unblock(admin, { identity: eveId });
  const back = await turnOn(eve, { devices: true });
  await askThroughNewLink(back, { admin, albumId: id });
  await expect.poll(() => answerTo(eveId, admin), PATIENT).not.toBe("accepted");
  expect((await back.store.folders()).folders).toEqual([]);
  await acceptAsk(admin, { albumId: id });
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 60_000);

it.each<{ role: "Viewer" | "Collaborator" }>([{ role: "Viewer" }, { role: "Collaborator" }])(
  "somebody already in the album stays in it through a block and an unblock: $role",
  async ({ role }) => {
    const { ada, who, id, key } = role === "Viewer" ? await eveCameIn() : await doraIsIn();
    await expect.poll(() => savedAlbum(ada.deps).notes?.[id]?.state, PATIENT).toBe("in");
    await turnOff(ada);
    // After a restart only what is on the disk tells that they came.
    const admin = await turnOn(ada, { devices: true });
    block(admin, { identity: id });
    await admin.store.requests();
    await unblock(admin, { identity: id });
    expect(answerTo(id, admin)).toBe("accepted");
    expect(savedAlbum(admin.deps).holders?.[key]).toBe(id);
    expect(savedAlbum(admin.deps).notes?.[id]?.state).toBe("in");
    await expectInAlbum(who);
    await Promise.all([admin.store.close(), who.store.close()]);
  },
  60_000,
);

it("a yes cut short before the block ends alone: another one that still waits stays", async () => {
  const { ada, eve, dora, eveId, eveKey, doraId } = await eveAccepted();
  // The app stopped before it saved whose drive Eve asked with. Dora's yes is not collected either, as far as Ada knows.
  changeSaved(ada.deps, ({ holders = {}, standings, ...album }) => {
    const { [eveKey]: _eves, ...others } = holders;
    const seat = { key: eveKey, role: "reader" };
    const eves = { name: "lettingIn", counter: 0, wasListed: false, seat };
    return { ...album, holders: others, standings: { ...standings, [eveId]: eves } };
  });
  ada.deps.isBlocked = (identity) => identity === eveId;
  const admin = await turnOn(ada, { devices: true });
  const [back, stays] = [
    await turnOn(eve, { devices: true }),
    await turnOn(dora, { devices: true }),
  ];
  await expect.poll(() => savedAlbum(admin.deps).notes?.[eveId]?.state, PATIENT).toBe("out");
  expect(savedAlbum(admin.deps).answers).toEqual({ [doraId]: "accepted", [eveId]: "declined" });
  await expectInAlbum(stays);
  expect((await back.store.folders()).folders).toEqual([]);
  await Promise.all([admin, back, stays].map(({ store }) => store.close()));
}, 60_000);

it("a yes tapped after the block is refused", async () => {
  const { ada, dora, id, doraId, doraKey } = await doraInAdasAlbum();
  expect((await ada.store.removeMember(id, doraKey))[0]).toBeNull();
  await expectRemoved(dora);
  await askThroughNewLink(dora, { admin: ada, albumId: id });
  const asks = async () => (await ada.store.requests()).requests;
  await expect.poll(async () => (await asks()).length, PATIENT).toBe(1);
  const [{ requesterKey = "", requesterIdentity } = {}] = await asks();
  ada.deps.isBlocked = (identity) => identity === doraId;
  const shown = { askedBy: requesterIdentity };
  const [error] = await ada.store.respond(id, requesterKey, true, "member", shown);
  expect(error?.code).toBe(PhotoError.REQUEST_CANCELLED);
  await Promise.all([ada.store.close(), dora.store.close()]);
}, 60_000);

interface ShutOptions {
  /** Whose identity drive waits, and whose drive in the album cannot be opened. */
  identity: string;
  key: string;
}

/** The Admin's app starts with this person blocked, and their drives do not open until `letOpen`. */
async function startWithShutDrives({ hub, node, deps: before }: Phone, options: ShutOptions) {
  const { identity, key } = options;
  const { promise: opened, resolve } = Promise.withResolvers<void>();
  let isOpen = false;
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = restarted(before);
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const [asked] = args;
    if (asked === identity) await opened;
    if (asked === key && !isOpen) return [new Error("cannot open now"), null];
    return open(...args);
  };
  deps.isBlocked = (each) => each === identity;
  const store = createPhotoStore(deps);
  await store.ready();
  function letOpen(): void {
    isOpen = true;
    resolve();
  }
  return { admin: { hub, node, deps, store }, letOpen };
}

function unsureOn(admin: Phone): string[] | undefined {
  return savedAlbum(admin.deps).unsureYeses;
}

const ROLES: { role: "Viewer" | "Collaborator" }[] = [{ role: "Viewer" }, { role: "Collaborator" }];

it.each(ROLES)(
  "somebody in the album is never put out because their drive is slow or does not open: $role",
  async ({ role }) => {
    const { ada, who, id, key } = role === "Viewer" ? await eveCameIn() : await doraIsIn();
    const album = savedAlbum(ada.deps).id ?? "";
    await expect.poll(() => savedAlbum(ada.deps).notes?.[id]?.state, PATIENT).toBe("in");
    await Promise.all([turnOff(who), turnOff(ada)]);
    function expectStillIn(admin: Phone): void {
      expect(answerTo(id, admin)).toBe("accepted");
      expect(savedAlbum(admin.deps).notes?.[id]?.state).toBe("in");
      expect(savedAlbum(admin.deps).holders?.[key]).toBe(id);
    }

    // The drives never open: the look gives up.
    const first = await startWithShutDrives(ada, { identity: id, key });
    const known = () => [
      answerTo(id, first.admin),
      savedAlbum(first.admin.deps).notes?.[id]?.state,
      unsureOn(first.admin),
    ];
    await expect.poll(known, PATIENT).toEqual(["accepted", "in", [id]]);
    expectStillIn(first.admin);
    await turnOff(first.admin);

    // They open late, after a restart.
    const { admin, letOpen } = await startWithShutDrives(first.admin, { identity: id, key });
    expect(unsureOn(admin)).toEqual([id]);
    const started = Date.now();
    await unblock(admin, { identity: id });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(unsureOn(admin)).toEqual([id]);
    letOpen();
    await expect.poll(() => unsureOn(admin), PATIENT).toBeUndefined();
    expectStillIn(admin);
    await addPhoto(admin, { albumId: album });
    const back = await turnOn(who, { devices: true });
    await expectInAlbum(back);
    await expect.poll(() => photosOn(back), PATIENT).toEqual(["after-block.jpg"]);
    await Promise.all([admin.store.close(), back.store.close()]);
  },
  90_000,
);

it("somebody in the album is not put out when a read of their drive ends without an answer", async () => {
  const { ada, who, id } = await eveCameIn();
  await expect.poll(() => savedAlbum(ada.deps).notes?.[id]?.state, PATIENT).toBe("in");
  await Promise.all([turnOff(who), turnOff(ada)]);
  const unread = new Set(["/requests.json", "/holding.json"]);
  const admin = await turnOn(ada, { devices: true, unread });
  block(admin, { identity: id });
  await expect.poll(() => unsureOn(admin), PATIENT).toEqual([id]);
  expect(answerTo(id, admin)).toBe("accepted");
  unread.clear();
  const back = await turnOn(who, { devices: true });
  await expect.poll(() => unsureOn(admin), PATIENT).toBeUndefined();
  expect(answerTo(id, admin)).toBe("accepted");
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 60_000);

it.each([{ isUnblocked: false }, { isUnblocked: true }])(
  "a yes that may not be collected gives nothing until that is known, and then ends, unblocked: $isUnblocked",
  async ({ isUnblocked }) => {
    const { ada, dora, id, doraId } = await doraAcceptedAgain();
    await turnOff(ada);
    const unread = new Set(["/requests.json", "/holding.json"]);
    const first = await turnOn(ada, { devices: true, unread });
    block(first, { identity: doraId });
    if (isUnblocked) await unblock(first, { identity: doraId });
    await expect.poll(() => unsureOn(first), PATIENT).toEqual([doraId]);
    await turnOff(first);

    const admin = await turnOn(first, { devices: true, unread });
    if (!isUnblocked) block(admin, { identity: doraId });
    const said = notesSaidIn(admin);
    await addPhoto(admin, { albumId: id });
    let back = await turnOn(dora, { devices: true });
    // Dora's phone is here, and gets nothing.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(unsureOn(admin)).toEqual([doraId]);
    await expectRemoved(back);
    expect(await photosOn(back)).toEqual([]);

    await turnOff(back);
    unread.clear();
    back = await turnOn(back, { devices: true });
    await expect.poll(() => savedAlbum(admin.deps).notes?.[doraId]?.state, PATIENT).toBe("out");
    expect([answerTo(doraId, admin), unsureOn(admin)]).toEqual(["declined", undefined]);
    await expectRemoved(back);
    expect(await photosOn(back)).toEqual([]);
    expect(said).not.toContain(doraId);
    if (isUnblocked) {
      // The request that yes answered is over with it: she asks again.
      expect((await admin.store.requests()).requests).toEqual([]);
      await askThroughNewLink(back, { admin, albumId: id });
      await acceptAsk(admin, { albumId: id });
      await expectInAlbum(back);
    }
    await Promise.all([admin.store.close(), back.store.close()]);
  },
  90_000,
);

it("a yes that is not collected gives nothing after the unblock, and ends when their phone is back", async () => {
  const { ada, dora, doraId } = await doraAcceptedAgain();
  const { holders = {} } = savedAlbum(ada.deps);
  const key = Object.keys(holders).find((each) => holders[each] === doraId) ?? "";
  await turnOff(ada);
  const { admin, letOpen } = await startWithShutDrives(ada, { identity: doraId, key });
  await unblock(admin, { identity: doraId });
  expect([answerTo(doraId, admin), unsureOn(admin)]).toEqual(["accepted", [doraId]]);
  letOpen();
  // Her drive in the album is from before the Remove. Only her phone can tell that the ask is not an old copy.
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expect(unsureOn(admin)).toEqual([doraId]);
  const back = await turnOn(dora, { devices: true });
  await expect.poll(() => savedAlbum(admin.deps).notes?.[doraId]?.state, PATIENT).toBe("out");
  await expect.poll(() => answerTo(doraId, admin), PATIENT).toBe("declined");
  await expectRemoved(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 60_000);

it("somebody in the album is not put out by an old copy of their ask", async () => {
  const REQUESTS = "/requests.json";
  const { ada, eve, eveId } = await eveAccepted();
  const oldCopy = ada.node.replicas.get(eveId)?.files.get(REQUESTS);
  if (oldCopy === undefined) throw new Error("Ada's phone has no copy of the ask");
  const kept = { ...oldCopy };
  const first = await turnOn(ada, { devices: true });
  const who = await turnOn(eve, { devices: true });
  await expectInAlbum(who);
  await expect.poll(() => savedAlbum(first.deps).notes?.[eveId]?.state, PATIENT).toBe("in");
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  await Promise.all([turnOff(who), turnOff(first)]);
  first.node.replicas.get(eveId)?.files.set(REQUESTS, kept);

  const admin = await turnOn(first, { devices: true });
  block(admin, { identity: eveId });
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expect(answerTo(eveId, admin)).toBe("accepted");
  expect(savedAlbum(admin.deps).notes?.[eveId]?.state).toBe("in");
  const back = await turnOn(who, { devices: true });
  await expect.poll(() => unsureOn(admin), PATIENT).toBeUndefined();
  expect(answerTo(eveId, admin)).toBe("accepted");
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 90_000);

it("a yes in doubt gives nothing after the unblock when the ask was taken back meanwhile", async () => {
  const { ada, dora, id, doraId } = await doraAcceptedAgain();
  await turnOff(ada);
  const unread = new Set(["/requests.json", "/holding.json"]);
  const first = await turnOn(ada, { devices: true, unread });
  block(first, { identity: doraId });
  await expect.poll(() => unsureOn(first), PATIENT).toEqual([doraId]);
  await turnOff(first);
  const alone = await turnOn(dora, { devices: true });
  const [{ code = "" } = {}] = (await alone.store.folders()).asks;
  expect((await alone.store.cancelAsk(code))[0]).toBeNull();
  await turnOff(alone);

  const admin = await turnOn(first, { devices: true });
  block(admin, { identity: doraId });
  const back = await turnOn(alone, { devices: true });
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  await unblock(admin, { identity: doraId });
  await addPhoto(admin, { albumId: id });
  await turnOff(back);
  const later = await turnOn(back, { devices: true });
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  await expectRemoved(later);
  expect(await photosOn(later)).toEqual([]);
  expect(unsureOn(admin)).toEqual([doraId]);
  await Promise.all([admin.store.close(), later.store.close()]);
}, 90_000);
