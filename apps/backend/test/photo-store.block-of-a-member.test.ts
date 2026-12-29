/** A block puts nobody out who is in the album, also when this phone only has old copies of their drives or never told them the yes. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import { restarted } from "./fakes/fake-store-deps.ts";
import { setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  block,
  doraInAdasAlbum,
  eveAccepted,
  expectInAlbum,
  type Phone,
  savedAlbum,
  turnOff,
  turnOn,
  unblock,
} from "./fakes/limited-phone.ts";
import { moveAlbum } from "./fakes/move-album.ts";

const PATIENT = { timeout: 20_000 };
const REQUESTS = "/requests.json";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** What the album on this phone says of somebody. */
function standingOf(identity: string, admin: Phone) {
  const { answers, notes, unsureYeses } = savedAlbum(admin.deps);
  return { answer: answers?.[identity], state: notes?.[identity]?.state, unsureYeses };
}

const IN_IT = { answer: "accepted", state: "in", unsureYeses: undefined };

it.each([{ isRestarted: false }, { isRestarted: true }])(
  "a member who did not hear yet that they followed the album to its new place stays in it, restarted: $isRestarted",
  async ({ isRestarted }) => {
    const { ada, dora, id, doraId } = await doraInAdasAlbum();
    await expect.poll(() => savedAlbum(dora.deps).notes?.[doraId]?.state, PATIENT).toBe("in");
    await turnOff(dora);
    const shareKey = await moveAlbum(ada, { folderId: id });
    const { network } = ada.deps;
    const send = network.sendAnswer.bind(network);
    let isCut = false;
    network.sendAnswer = (...args: Parameters<typeof send>) => {
      if ((args[1] as { answer?: string }).answer !== "accepted") return send(...args);
      isCut = true;
      setFakeNodeConnected({ hub: dora.hub, node: dora.node, connected: false });
      return Promise.resolve(false);
    };
    const back = await turnOn(dora, { devices: true });
    await expect.poll(() => isCut, PATIENT).toBe(true);
    await expect.poll(() => savedAlbum(ada.deps).moving?.[doraId], PATIENT).toBeUndefined();
    let admin = ada;
    if (isRestarted) {
      await turnOff(ada);
      admin = await turnOn(ada, { devices: true });
    } else network.sendAnswer = send;
    block(admin, { identity: doraId });
    await wait(2_000);
    await unblock(admin, { identity: doraId });
    setFakeNodeConnected({ hub: back.hub, node: back.node, connected: true });
    async function places() {
      const { folders } = await back.store.folders();
      return folders.map((album) => ({ shareKey: album.shareKey, notice: album.notice?.kind }));
    }
    await expect.poll(places, PATIENT).toEqual([{ shareKey, notice: undefined }]);
    await Promise.all([admin.store.close(), back.store.close()]);
  },
  90_000,
);

/** Whether the Admin's phone gives them the album now. */
function isServed(identity: string, admin: Phone): boolean | undefined {
  const discoveryKey = admin.deps.drives.discoveryKeyOf(savedAlbum(admin.deps).shareKey ?? "");
  return admin.node.mayServe?.({ identity, discoveryKey });
}

it.each([{ isStopped: false }, { isStopped: true }])(
  "somebody blocked before they had the album gets nothing of it while their slow phone is asked, app stopped meanwhile: $isStopped",
  async ({ isStopped }) => {
    const { ada, eve, eveId } = await eveAccepted();
    const answered = Promise.withResolvers<void>();
    const reach = { devices: true, updateAfter: answered.promise };
    let admin = await turnOn(ada, reach);
    // The yes never reaches Eve's phone, so her ask stays open.
    const { network } = admin.deps;
    const send = network.sendAnswer.bind(network);
    network.sendAnswer = (...args: Parameters<typeof send>) => {
      const isYes = (args[1] as { answer?: string }).answer === "accepted";
      return isYes ? Promise.resolve(false) : send(...args);
    };
    const who = await turnOn(eve, { devices: true });
    await wait(1_500);
    expect(isServed(eveId, admin)).toBe(true);
    block(admin, { identity: eveId });
    await wait(200);
    expect(isServed(eveId, admin)).toBe(false);
    expect(standingOf(eveId, admin).unsureYeses).toEqual([eveId]);
    if (isStopped) {
      await turnOff(admin);
      const off = admin;
      off.deps.isBlocked = (identity) => identity === eveId;
      admin = await turnOn(off, reach);
      expect(isServed(eveId, admin)).toBe(false);
    }
    answered.resolve();
    await expect.poll(() => standingOf(eveId, admin).answer, PATIENT).not.toBe("accepted");
    expect(isServed(eveId, admin)).toBe(false);
    await Promise.all([admin.store.close(), who.store.close()]);
  },
  90_000,
);

it("a member who is blocked stays in the album while their slow phone is asked, and gets it again after", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const first = await turnOn(ada, { devices: true });
  const who = await turnOn(eve, { devices: true });
  await expectInAlbum(who);
  await expect.poll(() => savedAlbum(first.deps).notes?.[eveId]?.state, PATIENT).toBe("in");
  const { counter } = savedAlbum(first.deps).notes?.[eveId] ?? {};
  await turnOff(first);
  const answered = Promise.withResolvers<void>();
  const reach = {
    devices: true,
    isWithoutNotes: true,
    unread: new Set(["/holding.json"]),
    updateAfter: answered.promise,
  };
  const admin = await turnOn(first, reach);
  await wait(1_000);
  block(admin, { identity: eveId });
  await wait(2_000);
  expect(standingOf(eveId, admin)).toEqual({ ...IN_IT, unsureYeses: [eveId] });
  await expectInAlbum(who);
  reach.unread.clear();
  answered.resolve();
  await turnOff(who);
  const back = await turnOn(who, { devices: true });
  await expect.poll(() => standingOf(eveId, admin), PATIENT).toEqual(IN_IT);
  await expect.poll(() => isServed(eveId, admin), PATIENT).toBe(true);
  expect(savedAlbum(admin.deps).notes?.[eveId]?.counter).toBe(counter);
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 90_000);

it("a block that was saved just before the app stopped holds from the start", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const off = { ...ada, deps: { ...ada.deps, isBlocked: (each: string) => each === eveId } };
  const answered = Promise.withResolvers<void>();
  const admin = await turnOn(off, { devices: true, updateAfter: answered.promise });
  expect(isServed(eveId, admin)).toBe(false);
  expect(standingOf(eveId, admin).unsureYeses).toEqual([eveId]);
  // An unblock right after says nothing about the yes from before it.
  await unblock(admin, { identity: eveId });
  expect(isServed(eveId, admin)).toBe(false);
  answered.resolve();
  await Promise.all([admin.store.close(), eve.store.close()]);
}, 90_000);

it.each([{ blocked: "just before the app stopped" }, { blocked: "while the app starts" }])(
  "somebody blocked $blocked is not served at any moment of the start after that",
  async ({ blocked }) => {
    const { ada: before, eve, eveId } = await eveAccepted();
    // The album is served while the phone still opens the next one.
    const ada = await turnOn(before, { devices: true });
    expect((await ada.store.createFolder("Next"))[0]).toBeNull();
    await turnOff(ada);
    const { hub, node } = ada;
    setFakeNodeConnected({ hub, node, connected: true });
    // What the app answered before it stopped.
    node.mayServe = undefined;
    const deps = restarted(ada.deps);
    const openOwn = deps.drives.openOwn.bind(deps.drives);
    deps.drives.openOwn = async (...args: Parameters<typeof openOwn>) => {
      await wait(50);
      return openOwn(...args);
    };
    const isLate = blocked === "while the app starts";
    deps.isBlocked = (identity) => !isLate && identity === eveId;
    const store = createPhotoStore(deps);
    const admin: Phone = { hub, node, deps, store };
    let isUp = false;
    const up = store.ready().then(() => (isUp = true));
    if (isLate) {
      while (!isServed(eveId, admin)) await new Promise((resolve) => setImmediate(resolve));
      expect(isUp).toBe(false);
      block(admin, { identity: eveId });
    }
    const served: boolean[] = [];
    while (!isUp) {
      served.push(isServed(eveId, admin) ?? false);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await up;
    expect(served.length).toBeGreaterThan(0);
    expect(served.filter((each) => each)).toEqual([]);
    await Promise.all([store.close(), eve.store.close()]);
  },
  30_000,
);

it("a member of whom this phone only has the old ask is not put out by a block while their phone is off", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const oldAsk = ada.node.replicas.get(eveId)?.files.get(REQUESTS);
  if (oldAsk === undefined) throw new Error("Ada's phone has no copy of the ask");
  const kept = { ...oldAsk };
  const first = await turnOn(ada, { devices: true });
  const who = await turnOn(eve, { devices: true });
  await expectInAlbum(who);
  await expect.poll(() => savedAlbum(first.deps).notes?.[eveId]?.state, PATIENT).toBe("in");
  await wait(1_500);
  await Promise.all([turnOff(who), turnOff(first)]);
  first.node.replicas.get(eveId)?.files.set(REQUESTS, kept);
  // What her drive in the album says never reached Ada's phone.
  const admin = await turnOn(first, { devices: true, unread: new Set(["/holding.json"]) });
  block(admin, { identity: eveId });
  await expect
    .poll(() => standingOf(eveId, admin), PATIENT)
    .toEqual({ ...IN_IT, unsureYeses: [eveId] });
  await unblock(admin, { identity: eveId });
  const back = await turnOn(who, { devices: true });
  await expect.poll(() => standingOf(eveId, admin), PATIENT).toEqual(IN_IT);
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 90_000);
