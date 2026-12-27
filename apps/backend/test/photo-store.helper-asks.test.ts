/** A helper that keeps asks while the Admin's phone is off, on fakes. Real phones: `p2p-helper-asks.e2e.test.ts`. */
import * as nodeCrypto from "node:crypto";
import { afterEach, expect, it } from "vite-plus/test";
import { inviteTopic } from "../src/membership/invite.ts";
import { writeCard } from "../src/membership/letters.ts";
import type { ChannelMessage, FriendMessage } from "../src/membership/records.ts";
import type { P2pEvent } from "../src/p2p-log.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { createPhotoStore } from "../src/photo-store.ts";
import { PEER_PROTOCOL } from "../src/versions.ts";
import {
  type FakeStoreDeps,
  fakeStoreDeps,
  joinAsMember,
  restarted,
} from "./fakes/fake-store-deps.ts";
import { createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import { albumsOf, connectionsWith, identityOf, nameHelper, type Phone } from "./help-messages.ts";

interface TestPhone extends Phone {
  deps: FakeStoreDeps;
  /** Every message this phone sent. */
  sent: ChannelMessage[];
  events: P2pEvent[];
  stop(): Promise<void>;
}

const running = new Set<TestPhone>();

afterEach(async () => {
  await Promise.all([...running].map((phone) => phone.stop()));
});

async function started(before: FakeStoreDeps) {
  const sent: ChannelMessage[] = [];
  const events: P2pEvent[] = [];
  const deps = { ...before, log: (event: P2pEvent) => void events.push(event) };
  const { drives, network } = deps;
  const { sendAnswer } = network;
  network.sendAnswer = (conn: number, message: ChannelMessage) => {
    const isSent = sendAnswer(conn, message);
    if (isSent) sent.push(message);
    return isSent;
  };
  const store = createPhotoStore(deps);
  const phone = {
    deps,
    drives,
    network,
    store,
    sent,
    events,
    async stop() {
      running.delete(phone);
      await store.close();
    },
  };
  running.add(phone);
  await store.ready();
  return phone;
}

type Started = Awaited<ReturnType<typeof started>>;

function phoneOn(hub: FakeHub, deviceName: string): Promise<Started> {
  return started(fakeStoreDeps({ hub, deviceName, driveOpenTimeoutMs: 500 }));
}

async function restart(phone: Started): Promise<Started> {
  await phone.stop();
  return started(restarted(phone.deps));
}

async function until(isDone: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await isDone())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 400));
}

function kindsSent(phone: Started): string[] {
  return phone.sent.flatMap((message) => ("kind" in message ? [message.kind] : []));
}

function helperFile(phone: Started): string | undefined {
  const { fs, path, storageDir } = phone.deps;
  const file = path.join(storageDir, "helping.json");
  return fs.existsSync(file) ? String(fs.readFileSync(file, "utf8")) : undefined;
}

function topicsOf(phone: Started): string[] {
  const { joins } = phone.network.debug() as { joins: { topic: string }[] };
  return joins.map(({ topic }) => topic);
}

function topicOf(code: string): string {
  return inviteTopic(code, nodeCrypto as never).toString("hex");
}

/** Ada's album with Mac in it as a Collaborator. */
async function world() {
  const hub = createFakeHub();
  const [ada, mac] = await Promise.all([phoneOn(hub, "Ada"), phoneOn(hub, "Mac")]);
  const [error, created] = await ada.store.createFolder("Trip");
  if (error) throw error;
  const { id: folderId, shareKey, invite } = created.folder;
  await joinAsMember(ada.store, folderId, mac.store, shareKey);
  const link = { code: invite?.code ?? "", owner: identityOf(ada) };
  return { hub, ada, mac, folderId, shareKey, link };
}

/** Ada names Mac, and hears whose asks Mac keeps. */
async function named(ada: Started, mac: Started): Promise<void> {
  const timesHeard = () => ada.events.filter(({ event }) => event === "helper.askers").length;
  const before = timesHeard();
  await until(() => connectionsWith(ada, identityOf(mac)).length > 0, "Ada and Mac to meet");
  await ada.store.setHelper({ identity: identityOf(mac) });
  await nameHelper(ada, { helper: identityOf(mac) });
  await until(() => timesHeard() > before, "the helper's answer");
  await settled();
}

/** Zoe asks through Mac while Ada is off, and goes off. */
async function askedThroughHelper() {
  const scene = await world();
  const { hub, ada, mac, link } = scene;
  await named(ada, mac);
  await ada.stop();
  const zoe = await phoneOn(hub, "Zoe");
  await zoe.store.ask(link);
  await until(() => (helperFile(mac) ?? "").includes(identityOf(zoe)), "the ask on the helper");
  return { ...scene, zoe };
}

async function requestNames(admin: Started): Promise<string[]> {
  const { requests } = await admin.store.requests();
  return requests.map(({ requesterName }) => requesterName);
}

it("shows the Admin the ask of a phone it never met, once, and not again after a No", async () => {
  const { ada, mac, zoe, folderId, link } = await askedThroughHelper();
  const zoeId = identityOf(zoe);
  await zoe.stop();
  const adaAgain = await started(restarted(ada.deps));
  const macAgain = await restart(mac);
  await named(adaAgain, macAgain);
  const { requests } = await adaAgain.store.requests();
  expect(requests).toEqual([
    expect.objectContaining({ requesterName: "Zoe", requesterIdentity: zoeId, viaInvite: true }),
  ]);
  const key = requests[0]?.requesterKey ?? "";
  expect(await adaAgain.store.respond(folderId, key, false)).toEqual([null, { ok: true }]);
  await named(adaAgain, macAgain);
  expect(await requestNames(adaAgain)).toEqual([]);

  // A newer ask is a new request, whichever way it comes.
  await adaAgain.stop();
  const zoeAgain = await started(restarted(zoe.deps));
  await zoeAgain.store.cancelAsk(link.code);
  await zoeAgain.store.ask(link);
  await until(() => kindsSent(zoeAgain).filter((kind) => kind === "ask").length > 0, "a new ask");
  await settled();
  await zoeAgain.stop();
  const adaLast = await started(restarted(adaAgain.deps));
  await named(adaLast, macAgain);
  expect(await requestNames(adaLast)).toEqual(["Zoe"]);
}, 40_000);

it("counts an ask that came both ways once, and lets somebody in who is off", async () => {
  const { ada, mac, zoe, folderId } = await askedThroughHelper();
  const adaAgain = await started(restarted(ada.deps));
  await named(adaAgain, mac);
  await until(async () => (await requestNames(adaAgain)).length > 0, "the ask on the Admin");
  expect(await requestNames(adaAgain)).toEqual(["Zoe"]);
  await zoe.stop();
  await settled();
  const { requests } = await adaAgain.store.requests();
  expect(requests).toHaveLength(1);
  const key = requests[0]?.requesterKey ?? "";
  expect(await adaAgain.store.respond(folderId, key, true)).toEqual([null, { ok: true }]);
  await named(adaAgain, mac);
  expect(await requestNames(adaAgain)).toEqual([]);
}, 40_000);

it("forgets an ask its asker takes back, on the helper and on the Admin's phone", async () => {
  const { ada, mac, zoe, link } = await askedThroughHelper();
  const adaAgain = await started(restarted(ada.deps));
  await named(adaAgain, mac);
  expect(await requestNames(adaAgain)).toEqual(["Zoe"]);
  await zoe.store.cancelAsk(link.code);
  await until(() => !(helperFile(mac) ?? "").includes(identityOf(zoe)), "the helper to forget");
  await until(async () => (await requestNames(adaAgain)).length === 0, "the Admin to forget");
}, 40_000);

it("does not bring back an ask that was taken back while the helper was off", async () => {
  const { ada, mac, zoe, link } = await askedThroughHelper();
  await mac.stop();
  await zoe.store.cancelAsk(link.code);
  const adaAgain = await started(restarted(ada.deps));
  await until(() => connectionsWith(adaAgain, identityOf(zoe)).length > 0, "Ada and Zoe to meet");
  const macAgain = await started(restarted(mac.deps));
  await named(adaAgain, macAgain);
  expect(helperFile(macAgain)).toContain(identityOf(zoe));
  expect(await requestNames(adaAgain)).toEqual([]);
  await zoe.stop();
  await settled();
  await named(adaAgain, macAgain);
  expect(await requestNames(adaAgain)).toEqual([]);
}, 40_000);

/** The phone while the newest version of `identity`'s drive is known and not all here: other reads give an older one, without the ask. */
function withNewestMissing(phone: FakeStoreDeps, options: { identity: string }): FakeStoreDeps {
  const { drives } = phone;
  const open: DriveStore["open"] = async (key, openOptions) => {
    const opened = await drives.open(key, openOptions);
    const [, drive] = opened;
    if (drive === null || key !== options.identity) return opened;
    const partly: Partial<Drive> = {
      async readSmall(path, ...rest) {
        if (path !== "/requests.json") return drive.readSmall(path, ...rest);
        const [, limits] = rest;
        if (limits?.older === false) throw new Error("not all here");
        return JSON.stringify({ version: 1, requests: {} });
      },
    };
    return [null, Object.assign(Object.create(drive) as Drive, partly)];
  };
  return { ...phone, drives: Object.assign(Object.create(drives) as typeof drives, { open }) };
}

it("keeps a relayed ask while the version of the asker's drive that has it is not all here", async () => {
  const { ada, mac, zoe } = await askedThroughHelper();
  const partly = withNewestMissing(restarted(ada.deps), { identity: identityOf(zoe) });
  const adaAgain = await started(partly);
  await until(() => connectionsWith(adaAgain, identityOf(zoe)).length > 0, "Ada and Zoe to meet");
  await named(adaAgain, mac);
  expect(await requestNames(adaAgain)).toEqual(["Zoe"]);
  expect(await requestNames(adaAgain)).toEqual(["Zoe"]);
}, 40_000);

it("shows its requests soon while others claim to be the asker", async () => {
  const { hub, ada, mac, zoe, link } = await askedThroughHelper();
  const zoeId = identityOf(zoe);
  await zoe.stop();
  const adaAgain = await started(restarted(ada.deps));
  await named(adaAgain, mac);
  const posers = Array.from({ length: 4 }, () => fakeStoreDeps({ hub }).network);
  for (const network of posers) {
    network.start(zoeId, () => {}, PEER_PROTOCOL);
    network.join(topicOf(link.code), { server: true });
  }
  await until(() => connectionsWith(adaAgain, zoeId).length === posers.length, "the claims");
  const start = Date.now();
  expect(await requestNames(adaAgain)).toEqual(["Zoe"]);
  expect(Date.now() - start).toBeLessThan(4_000);
  await Promise.all(posers.map((network) => network.close()));
}, 60_000);

it("sends nothing and keeps nothing on a phone no Admin named", async () => {
  const { hub, ada, mac, link } = await world();
  const eve = await phoneOn(hub, "Eve");
  await eve.store.ask(link);
  await until(() => connectionsWith(eve, identityOf(ada)).length > 0, "Eve and Ada to meet");
  eve.network.join(mac.drives.discoveryKeyOf(identityOf(mac)), { server: false });
  await until(() => connectionsWith(eve, identityOf(mac)).length > 0, "Eve and Mac to meet");
  await settled();
  const before = [mac, ada].map((phone) => phone.sent.length);

  const sign: Phone["drives"]["signAsIdentity"] = (message: Uint8Array) =>
    eve.drives.signAsIdentity(message);
  const eveId = identityOf(eve);
  const text = { v: 1, from: eveId, helper: identityOf(mac), boxKey: "ab".repeat(32) } as const;
  const [signError, card] = await writeCard(sign, text);
  if (signError) throw signError;
  const messages: FriendMessage[] = [
    { kind: "help", card, albums: await albumsOf(ada) },
    { kind: "cardWanted", topic: topicOf(link.code) },
    { kind: "card", ...card },
    { kind: "ask", ...card },
    { kind: "askers", askers: [{ code: link.code, identity: eveId }] },
    { kind: "letter", ...card },
  ];
  const taken = [mac, ada].flatMap((phone) => {
    const [conn = 0] = connectionsWith(eve, identityOf(phone));
    return messages.map((message) => eve.network.sendAnswer(conn, message));
  });
  expect(new Set(taken)).toEqual(new Set([true]));
  await settled();
  expect([mac, ada].map((phone) => phone.sent.length)).toEqual(before);
  expect([mac, ada].map(helperFile)).toEqual([undefined, undefined]);
  const helperKinds = ["help", "cardWanted", "card", "ask", "askers", "letter"];
  const all = [...kindsSent(mac), ...kindsSent(ada)];
  expect(all.filter((kind) => helperKinds.includes(kind))).toEqual([]);
}, 40_000);

it("gives no ask to a helper whose card another phone signed", async () => {
  const { hub, ada, mac, link } = await world();
  await ada.stop();
  const zoe = await phoneOn(hub, "Zoe");
  await zoe.store.ask(link);
  zoe.network.join(mac.drives.discoveryKeyOf(identityOf(mac)), { server: false });
  await until(() => kindsSent(zoe).includes("cardWanted"), "Zoe to ask for the card");
  const sign: Phone["drives"]["signAsIdentity"] = (message: Uint8Array) =>
    mac.drives.signAsIdentity(message);
  const helper = identityOf(mac);
  const posing = { v: 1, from: link.owner, helper, boxKey: "ab".repeat(32) } as const;
  const [signError, card] = await writeCard(sign, posing);
  if (signError) throw signError;
  for (const conn of connectionsWith(mac, identityOf(zoe))) {
    mac.network.sendAnswer(conn, { kind: "card", ...card });
  }
  await settled();
  expect(kindsSent(zoe)).not.toContain("ask");
}, 40_000);

it("stays on the topic it serves when its own ask through that link ends", async () => {
  const { ada, mac, folderId } = await world();
  const [error] = await ada.store.turnOffInvite(folderId);
  if (error) throw error;
  const [link] = await albumsOf(ada);
  const code = link?.code ?? "";
  await named(ada, mac);
  const [askError] = await mac.store.ask({ code, owner: identityOf(ada) });
  expect(askError).toBeNull();
  const [cancelError] = await mac.store.cancelAsk(code);
  expect(cancelError).toBeNull();
  expect(topicsOf(mac)).toContain(topicOf(code));
}, 40_000);

it("keeps no ask once the helper is out of the album", async () => {
  const { ada, mac, zoe, folderId, link } = await askedThroughHelper();
  const adaAgain = await started(restarted(ada.deps));
  await named(adaAgain, mac);
  const { members } = await adaAgain.store.status();
  const isMac = ({ name }: { name: string }) => name === "Mac";
  const memberKey = members.find(isMac)?.key ?? "";
  const [error] = await adaAgain.store.removeMember(folderId, memberKey);
  expect(error).toBeNull();
  await until(() => !(helperFile(mac) ?? "").includes(identityOf(zoe)), "the helper to forget");
  expect(topicsOf(mac)).not.toContain(topicOf(link.code));
}, 40_000);
