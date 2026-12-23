/**
 * An old Admin whose `/admin.json` is written stays off its invite codes and its lists; the new
 * Admin serves its invite code after a restart; a done from a phone that is not the new Admin
 * leaves the album on the old Admin's phone.
 */
import { describe, it, expect } from "vite-plus/test";
import { createHash } from "node:crypto";
import { createPhotoStore, PhotoError } from "../src/photo-store.ts";
import { inviteTopic } from "../src/membership/invite.ts";
import type { PeerEvent, PeerNetwork } from "../src/ports/peer-network.ts";
import { addFakeNode, createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  FakeLoopbackServer,
  fakeStoreDeps,
  joinThroughAsk,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { handOver, holdsDone, type HandoverPhone } from "./fakes/handed-over-album.ts";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function until(check: () => boolean | Promise<boolean>, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (!(await check()) && Date.now() < deadline) await sleep(25);
  expect(await check()).toBe(true);
}
const topicOfCode = (code: string) => inviteTopic(code, { createHash } as never).toString("hex");

/** Records the topics a network is in and the events it reports. */
function watchNet(network: PeerNetwork) {
  const joined = new Set<string>();
  const events: PeerEvent[] = [];
  const join = network.join.bind(network);
  const leave = network.leave.bind(network);
  const start = network.start.bind(network);
  network.join = (topic, opts) => {
    joined.add(topic);
    return join(topic, opts);
  };
  network.leave = (topic) => {
    joined.delete(topic);
    return leave(topic);
  };
  network.start = (identity, onEvent, protocol) =>
    start(identity, (e) => (events.push(e), onEvent(e)), protocol);
  return { joined, events };
}

function phone(hub: ReturnType<typeof createFakeHub>, deviceName: string) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = fakeStoreDeps({
    hub,
    node,
    deviceName,
    server: new FakeLoopbackServer(),
  });
  const net = watchNet(deps.network);
  return { deps, node, net, store: createPhotoStore(deps) };
}
type Phone = ReturnType<typeof phone>;
type Debug = {
  identityDrive: string;
  folders: Array<{ handover?: { written: boolean }; takingOver?: string }>;
};
const debugOf = (store: { debugState(): unknown }) => store.debugState() as Debug;
const tripIn = async (store: Phone["store"]) =>
  (await store.folders()).folders.find((f) => f.name === "Trip")!;

/** Records each restarted phone's joins, and keeps Ben's phone from telling Ada's it has the album. */
const rewatch = (restartedPhone: HandoverPhone) => {
  holdsDone(restartedPhone.deps, { on: true });
  Object.assign(restartedPhone, { net: watchNet(restartedPhone.deps.network) });
};

async function scene() {
  const hub = createFakeHub();
  const ada = phone(hub, "Ada");
  const ben = phone(hub, "Ben");
  const cy = phone(hub, "Cy");
  for (const p of [ada, ben, cy]) await p.store.ready();
  const created = await ada.store.createFolder("Trip");
  const folderId = created[1]!.folder.id;
  const shareKey = created[1]!.folder.shareKey;
  const benKey = await joinThroughAsk(ada.store, folderId, ben.store, shareKey);
  const cyKey = await joinThroughAsk(ada.store, folderId, cy.store, shareKey);
  await until(async () => {
    const m = (await ada.store.status()).members;
    return m.length === 3 && m.every((x: { identity?: string }) => x.identity !== undefined);
  });
  const code = (await tripIn(ada.store)).invite!.code;
  return { hub, ada, ben, cy, folderId, shareKey, benKey, cyKey, code };
}

describe("an old Admin once /admin.json is written", () => {
  it("stays off its invite codes after a restart", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId, prepare: rewatch });
    expect(debugOf(s.ada.store).folders[0]!.handover?.written).toBe(true);
    expect(s.ada.net.joined.has(topicOfCode(s.code))).toBe(false);
    for (const p of [s.ada, s.ben, s.cy]) await p.store.close();
  }, 30_000);

  it("refuses to change the lists it handed over", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId, prepare: rewatch });
    const viewer = await s.ada.store.makeViewer(s.folderId, s.cyKey);
    expect(viewer[0]?.code).toBe(PhotoError.HANDOVER_REFUSED);
    const removed = await s.ada.store.removeMember(s.folderId, s.cyKey);
    expect(removed[0]?.code).toBe(PhotoError.HANDOVER_REFUSED);
    const ended = await s.ada.store.endInviteLink(s.folderId, 1);
    expect(ended[0]?.code).toBe(PhotoError.HANDOVER_REFUSED);
    const deleted = await s.ada.store.deleteAlbum(s.folderId);
    expect(deleted[0]?.code).toBe(PhotoError.HANDOVER_REFUSED);
    const cyAlbum = (await s.cy.store.folders()).folders[0]!.id;
    const byMember = await s.cy.store.endInviteLink(cyAlbum, 1);
    expect(byMember[0]?.code).toBe(PhotoError.NOT_CREATOR);
    for (const p of [s.ada, s.ben, s.cy]) await p.store.close();
  }, 30_000);
});

describe("the new Admin", () => {
  it("serves its invite code, before and after a restart", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId, prepare: rewatch });
    await until(async () => (await tripIn(s.ben.store)).role === "creator");
    const current = await tripIn(s.ben.store);
    expect(s.ben.net.joined.has(topicOfCode(current.invite!.code))).toBe(true);
    await s.ben.store.close();

    const deps = restarted(s.ben.deps);
    const net = watchNet(deps.network);
    const reopened = createPhotoStore(deps);
    await reopened.ready();
    expect(net.joined.has(topicOfCode(current.invite!.code))).toBe(true);
    expect(net.joined.has(String(deps.drives.discoveryKeyOf(current.shareKey)))).toBe(true);
    expect((await reopened.folders()).folders[0]!.notice).toEqual({
      kind: "madeAdmin",
      fromName: "Ada",
    });
    for (const store of [reopened, s.ada.store, s.cy.store]) await store.close();
  }, 30_000);
});

describe("an old Admin once /admin.json is written (more)", () => {
  it("refuses every other album change it no longer owns", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId, prepare: rewatch });
    const refused = PhotoError.HANDOVER_REFUSED;
    expect((await s.ada.store.makeMember(s.folderId, s.cyKey))[0]?.code).toBe(refused);
    expect((await s.ada.store.respond(s.folderId, "ab".repeat(32), true))[0]?.code).toBe(refused);
    expect((await s.ada.store.enroll("ef".repeat(32), "Zed"))[0]?.code).toBe(refused);
    const before = new Set(s.ada.net.joined);
    expect((await s.ada.store.turnOffInvite(s.folderId))[0]?.code).toBe(refused);
    expect([...s.ada.net.joined].filter((t) => !before.has(t))).toEqual([]);
    expect((await s.ada.store.saveInviteLink(s.folderId, Date.now() + 60_000))[0]?.code).toBe(
      refused,
    );
    expect((await s.ada.store.offerAlbum(s.folderId, s.cyKey))[0]?.code).toBe(refused);
    expect((await s.ada.store.takeBackOffer(s.folderId, s.cyKey))[0]?.code).toBe(refused);
    for (const p of [s.ada, s.ben, s.cy]) await p.store.close();
  }, 30_000);
});

describe("a done that is not from the new Admin", () => {
  it("leaves the album on Ada's phone", async () => {
    const s = await scene();
    await handOver({ from: s.ada, to: s.ben, folderId: s.folderId, prepare: rewatch });
    const adaIdentity = debugOf(s.ada.store).identityDrive;
    const conn = s.cy.net.events.find(
      (e): e is Extract<PeerEvent, { type: "identified" }> =>
        e.type === "identified" && e.identityKey === adaIdentity,
    )!.conn;
    s.cy.deps.network.sendAnswer(conn, {
      kind: "handoverDone",
      album: s.ada.deps.drives.discoveryKeyOf(s.shareKey),
    });
    await sleep(1_000);
    expect(debugOf(s.ada.store).folders).toHaveLength(1);
    for (const p of [s.ada, s.ben, s.cy]) await p.store.close();
  }, 30_000);
});

describe("a done before the handover is written", () => {
  it("leaves the album on Ada's phone", async () => {
    const s = await scene();
    const adaIdentity = debugOf(s.ada.store).identityDrive;
    const conn = s.ben.net.events.find(
      (e): e is Extract<PeerEvent, { type: "identified" }> =>
        e.type === "identified" && e.identityKey === adaIdentity,
    )!.conn;
    s.ben.deps.network.sendAnswer(conn, {
      kind: "handoverDone",
      album: s.ada.deps.drives.discoveryKeyOf(s.shareKey),
    });
    await sleep(1_000);
    expect(debugOf(s.ada.store).folders).toHaveLength(1);
    expect(debugOf(s.ada.store).folders[0]!.handover).toBeUndefined();
    for (const p of [s.ada, s.ben, s.cy]) await p.store.close();
  }, 30_000);
});
