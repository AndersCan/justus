/** The Admin names a helper and answers through it, on fakes. Real phones: `p2p-named-helper.e2e.test.ts`. */
import { afterEach, expect, it } from "vite-plus/test";
import { wireTextOf } from "../src/albums/keep-notes.ts";
import type { MembershipNote } from "../src/albums/membership-note.ts";
import type { HelperChoice } from "../src/membership/helper.ts";
import { type Helping, isHandedOn, YES_KEPT_MS } from "../src/membership/helping.ts";
import { type AskText, writeAsk } from "../src/membership/letters.ts";
import type { Asker, FriendMessage, Signed } from "../src/membership/records.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "./fakes/fake-store-deps.ts";
import { albumKeyFor, createFakeHub, type FakeHub } from "./fakes/fake-world.ts";
import {
  type HelperPhone,
  meeting,
  phoneOn,
  savedFile,
  setClocksAhead,
  settled,
  startPhone,
  startAgain,
  stopAll,
  until,
} from "./fakes/helper-phones.ts";
import { connectionsWith, identityOf } from "./help-messages.ts";

afterEach(stopAll);

const NAMED = { state: "ready", answersOnTheWay: 0 };

interface SharedOptions {
  name: string;
  members: readonly HelperPhone[];
}

/** An album of `admin` with `members` in it, and its link. */
async function albumOf(admin: HelperPhone, options: SharedOptions) {
  const { name, members } = options;
  const [error, created] = await admin.store.createFolder(name);
  if (error) throw error;
  const { id: folderId, shareKey, invite } = created.folder;
  for (const member of members) {
    await joinAsMember(admin.store, folderId, member.store, shareKey);
    await meeting(admin, member);
  }
  const link = { code: invite?.code ?? "", owner: identityOf(admin) };
  return { folderId, shareKey, link };
}

async function summaryOf(phone: HelperPhone, folderId: string) {
  return (await phone.store.folders()).folders.find(({ id }) => id === folderId);
}

async function helperIn(phone: HelperPhone, folderId: string) {
  return (await summaryOf(phone, folderId))?.helper;
}

/** Everybody whose ask `mac` keeps, and those with an answer it can hand over. */
function keptBy(mac: HelperPhone) {
  // Throws while there is no file: that a phone saved nothing shows nothing about what it keeps.
  const saved: Partial<Helping> = JSON.parse(savedFile(mac, "helping.json"));
  const { admins = {}, asks = [] } = saved;
  return {
    admins: Object.keys(admins),
    asks: asks.map(({ identity }) => identity),
    answered: asks.flatMap(({ identity, letter }) =>
      letter && isHandedOn(letter) ? [identity] : [],
    ),
  };
}

/** What `ada` saved about her helper. Throws when she saved nothing yet. */
function choiceOf(ada: HelperPhone): Pick<HelperChoice, "helper" | "past" | "answers"> {
  const {
    helper,
    past = [],
    answers = [],
  }: Partial<HelperChoice> = JSON.parse(savedFile(ada, "helper.json"));
  return { helper, past, answers };
}

async function name(admin: HelperPhone, options: { helper: HelperPhone; folderId: string }) {
  const { helper, folderId } = options;
  expect(await admin.store.setHelper({ identity: identityOf(helper) })).toEqual([
    null,
    { ok: true },
  ]);
  const identity = identityOf(helper);
  await until(async () => (await helperIn(admin, folderId))?.state === "ready", "the helper");
  expect(await helperIn(admin, folderId)).toMatchObject({ identity, ...NAMED });
}

async function requestsOn(admin: HelperPhone) {
  return (await admin.store.requests()).requests;
}

/** Ada's album with Mac in it, whom she named her helper. */
async function world(hub: FakeHub = createFakeHub()) {
  const [ada, mac] = await Promise.all([phoneOn(hub, "Ada"), phoneOn(hub, "Mac")]);
  const album = await albumOf(ada, { name: "Trip", members: [mac] });
  await name(ada, { helper: mac, folderId: album.folderId });
  return { hub, ada, mac, ...album };
}

/** Zoe asked through Mac while Ada was off, and is off herself now that Ada is back. */
async function askedWhileOff(given?: Awaited<ReturnType<typeof world>>) {
  const scene = given ?? (await world());
  await scene.ada.stop();
  const zoe = await phoneOn(scene.hub, "Zoe");
  const zoeId = identityOf(zoe);
  await zoe.store.ask(scene.link);
  await until(() => keptBy(scene.mac).asks.includes(zoeId), "the ask on the helper");
  await zoe.stop();
  const ada = await startAgain(scene.ada);
  await until(async () => (await requestsOn(ada)).length === 1, "the ask on Ada");
  return { ...scene, ada, zoe, zoeId };
}

async function answer(admin: HelperPhone, options: { folderId: string; approve: boolean }) {
  const { folderId, approve } = options;
  const [asked] = await requestsOn(admin);
  const { requesterKey = "", requesterIdentity } = asked ?? {};
  const shown = { askedBy: requesterIdentity };
  const role = approve ? "member" : undefined;
  const answered = await admin.store.respond(folderId, requesterKey, approve, role, shown);
  expect(answered).toEqual([null, { ok: true }]);
  return requesterKey;
}

function onTheWay(ada: HelperPhone, options: { folderId: string; count: number }): Promise<void> {
  const { folderId, count } = options;
  return until(async () => {
    return (await helperIn(ada, folderId))?.answersOnTheWay === count;
  }, `${count} answers on the way`);
}

it("lets somebody in who is never on together with the Admin", async () => {
  const { ada, mac, zoe, folderId, shareKey } = await askedWhileOff();
  const macAgain = await startAgain(mac);
  await until(async () => (await helperIn(ada, folderId))?.answersOnTheWay === 0, "the helper");
  await answer(ada, { folderId, approve: true });
  // Counted before anything is signed or sent: the app shows it right after the tap.
  expect(await helperIn(ada, folderId)).toMatchObject({ answersOnTheWay: 1 });
  await onTheWay(ada, { folderId, count: 0 });
  await ada.stop();

  const zoeAgain = await startAgain(zoe);
  await until(async () => {
    const { folders } = await zoeAgain.store.folders();
    return folders.some((album) => album.shareKey === shareKey && album.role === "member");
  }, "the album");
  await until(() => keptBy(macAgain).asks.length === 0, "the helper to forget the ask");

  const adaLast = await startAgain(ada);
  await meeting(adaLast, zoeAgain);
  await settled();
  expect(await requestsOn(adaLast)).toEqual([]);
  expect(await summaryOf(adaLast, folderId)).toMatchObject({ members: 3, helper: NAMED });
}, 60_000);

/** Mac's own drive in the album. */
function driveOf(member: HelperPhone): Promise<string> {
  const saved: { folders: { selfNs?: string; shareKey: string }[] } = JSON.parse(
    savedFile(member, "justus.json"),
  );
  const [album] = saved.folders;
  return member.deps.drives.keyOf(album?.selfNs ?? `member/${album?.shareKey}`);
}

interface AnswerOptions {
  folderId: string;
  mac: HelperPhone;
}

/** Ada says yes to Zoe, who is off, and Mac has it. */
async function sayYes(ada: HelperPhone, { folderId, mac }: AnswerOptions): Promise<HelperPhone> {
  const macAgain = await startAgain(mac);
  await until(async () => (await helperIn(ada, folderId))?.answersOnTheWay === 0, "the helper");
  await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 0 });
  return macAgain;
}

function albumOn(phone: HelperPhone, options: { shareKey: string }) {
  const { shareKey } = options;
  return until(async () => {
    const { folders } = await phone.store.folders();
    return folders.some((album) => album.shareKey === shareKey && album.role === "member");
  }, "the album");
}

it("knows the helper who brought the yes from the first moment, before their drive came", async () => {
  const { ada, mac, zoe, folderId, shareKey } = await askedWhileOff();
  const macAgain = await sayYes(ada, { folderId, mac });
  await ada.stop();
  const macDrive = await driveOf(macAgain);
  const deps = restarted(zoe.deps);
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    if (args[0] !== macDrive) return open(...args);
    return [Object.assign(new Error("nothing of it came yet"), { code: "REQUEST_TIMEOUT" }), null];
  };
  const zoeAgain = await startPhone(deps);
  await albumOn(zoeAgain, { shareKey });
  await settled();
  const discoveryKey = zoeAgain.drives.discoveryKeyOf(shareKey);
  const toMac = { identity: identityOf(macAgain), discoveryKey };
  expect(zoeAgain.deps.node.mayServe?.(toMac)).toBe(true);
}, 60_000);

it("lets somebody in who asked the helper while it is not known yet whose the listed drives are", async () => {
  const { ada, mac, zoe, zoeId, folderId, shareKey } = await askedWhileOff();
  await ada.stop();
  const { fs, storageDir, path } = ada.deps;
  const file = path.join(storageDir, "justus.json");
  const saved: { folders: object[] } = JSON.parse(savedFile(ada, "justus.json"));
  const folders = saved.folders.map((album) => ({ ...album, areHoldersKnown: undefined }));
  fs.writeFileSync(file, JSON.stringify({ ...saved, folders }));
  const deps = restarted(ada.deps);
  const open = deps.drives.open.bind(deps.drives);
  let isBroken = true;
  deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const [, drive] = opened;
    if (!drive) return opened;
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (...asked: Parameters<typeof readSmall>) => {
      if (isBroken && asked[0] === "/earlier.json") throw new Error("the disk is busy");
      return readSmall(...asked);
    };
    return opened;
  };
  const adaAgain = await startPhone(deps);
  await until(async () => (await requestsOn(adaAgain)).length === 1, "the ask on Ada");
  const macAgain = await sayYes(adaAgain, { folderId, mac });
  const zoeAgain = await startAgain(zoe);
  await albumOn(zoeAgain, { shareKey });
  await settled();
  expect(savedFile(adaAgain, "justus.json")).not.toContain("areHoldersKnown");
  const discoveryKey = adaAgain.drives.discoveryKeyOf(shareKey);
  for (const identity of [zoeId, identityOf(macAgain)]) {
    expect(adaAgain.deps.node.mayServe?.({ identity, discoveryKey })).toBe(true);
  }
  isBroken = false;
  await until(() => savedFile(adaAgain, "justus.json").includes("areHoldersKnown"), "the look");
  expect(await summaryOf(adaAgain, folderId)).toMatchObject({ members: 3 });
}, 60_000);

it("lets a friend in without a tap who took the invite while the Admin was off", async () => {
  const { hub, ada, mac, folderId, shareKey } = await world();
  const isFriend = (identity: string) => identity === identityOf(ada);
  const deps = fakeStoreDeps({ hub, deviceName: "Zoe", driveOpenTimeoutMs: 500 });
  const zoe = await startPhone(Object.assign(deps, { isFriend }));
  const zoeId = identityOf(zoe);
  const offering = ada.store.offerAlbum(folderId, zoeId, "reader");
  await until(async () => (await zoe.store.folders()).offers.length === 1, "the invite");
  expect(await offering).toMatchObject([null, { ok: true }]);
  await ada.stop();
  const [{ code, owner }] = (await zoe.store.folders()).offers as [{ code: string; owner: string }];
  expect((await zoe.store.joinOffer(code, owner))[0]).toBeNull();
  await until(() => keptBy(mac).asks.includes(zoeId), "the ask on the helper");
  await zoe.stop();
  const adaAgain = await startAgain(ada);
  await until(() => keptBy(mac).answered.includes(zoeId), "the yes on the helper");
  await adaAgain.stop();
  const zoeAgain = await startAgain(zoe);
  await until(async () => {
    const { folders } = await zoeAgain.store.folders();
    return folders.some((album) => album.shareKey === shareKey);
  }, "the album");
}, 60_000);

it("shows who the helper is while it is off", async () => {
  const { ada, mac, folderId } = await world();
  const { members } = await ada.store.status();
  const place = members.find((each: { name: string }) => each.name === "Mac");
  await until(async () => (await helperIn(ada, folderId))?.connected === true, "the helper here");
  await mac.stop();
  const adaAgain = await startAgain(ada);
  expect(await helperIn(adaAgain, folderId)).toEqual({
    identity: identityOf(mac),
    key: place?.key,
    name: "Mac",
    connected: false,
    lastSeenAt: expect.any(Number),
    ...NAMED,
  });
}, 40_000);

it("forgets on the helper an ask the Admin's own phone answered", async () => {
  const { hub, ada, mac, folderId, link } = await world();
  mac.cut.drives.add(await ada.drives.keyOf(`keyring/${folderId}`));
  const zoe = await phoneOn(hub, "Zoe");
  await zoe.store.ask(link);
  await until(() => keptBy(mac).asks.length === 1, "the ask on the helper");
  await until(async () => (await requestsOn(ada)).length === 1, "the ask on Ada");
  await answer(ada, { folderId, approve: true });
  await until(async () => (await zoe.store.folders()).folders.length === 1, "the album on Zoe");
  await until(() => keptBy(mac).asks.length === 0, "the helper to forget");
  await onTheWay(ada, { folderId, count: 0 });
}, 40_000);

it("leaves the ask on the helper while the asker cannot save the Admin's own answer", async () => {
  const { hub, ada, mac, folderId, link } = await world();
  const zoe = await phoneOn(hub, "Zoe");
  await zoe.store.ask(link);
  await until(() => keptBy(mac).asks.length === 1, "the ask on the helper");
  await until(async () => (await requestsOn(ada)).length === 1, "the ask on Ada");
  const { fs } = zoe.deps;
  const write = fs.writeFileSync.bind(fs);
  fs.writeFileSync = () => {
    throw new Error("ENOSPC");
  };
  await answer(ada, { folderId, approve: false });
  await until(async () => (await zoe.store.folders()).asks[0]?.status === "declined", "the No");
  await settled();
  expect(keptBy(mac).asks).toEqual([identityOf(zoe)]);
  fs.writeFileSync = write;
  await zoe.store.setName("Zoe B");
  await until(() => keptBy(mac).asks.length === 0, "the helper to forget");
}, 40_000);

it("hands on a No, and the ask made after it is a new request", async () => {
  const { ada, mac, zoe, zoeId, folderId, link } = await askedWhileOff();
  await answer(ada, { folderId, approve: false });
  await until(() => keptBy(mac).answered.includes(zoeId), "the No on the helper");
  await onTheWay(ada, { folderId, count: 0 });
  await ada.stop();
  const zoeAgain = await startAgain(zoe);
  await until(async () => {
    return (await zoeAgain.store.folders()).asks[0]?.status === "declined";
  }, "the No");
  await zoeAgain.store.ask(link);
  await until(() => {
    return keptBy(mac).asks.includes(zoeId) && !keptBy(mac).answered.includes(zoeId);
  }, "the new ask on the helper");
  await zoeAgain.stop();
  const adaAgain = await startAgain(ada);
  await until(async () => (await requestsOn(adaAgain)).length === 1, "the new request");
  expect(await helperIn(adaAgain, folderId)).toMatchObject({ answersOnTheWay: 0 });
}, 60_000);

it("counts a yes as on its way until the helper has the whole keyring, also after a restart", async () => {
  const { ada, mac, zoeId, folderId } = await askedWhileOff();
  const keyring = await ada.drives.keyOf(`keyring/${folderId}`);
  mac.cut.drives.add(keyring);
  await answer(ada, { folderId, approve: true });
  await until(() => mac.events.some(({ event }) => event === "helper.letter"), "the letter");
  await settled();
  expect(await helperIn(ada, folderId)).toMatchObject({ answersOnTheWay: 1 });
  expect(keptBy(mac)).toMatchObject({ asks: [zoeId], answered: [] });
  const adaAgain = await startAgain(ada);
  expect(await helperIn(adaAgain, folderId)).toMatchObject({ answersOnTheWay: 1 });
  await meeting(adaAgain, mac);
  await settled();
  expect(await helperIn(adaAgain, folderId)).toMatchObject({ answersOnTheWay: 1 });
  mac.cut.drives.clear();
  await onTheWay(adaAgain, { folderId, count: 0 });
}, 60_000);

it("counts a yes as on its way again when somebody else comes in, and not for a photo", async () => {
  const { hub, ada, mac, folderId, shareKey } = await askedWhileOff();
  await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 0 });
  await mac.stop();
  const summaries: (number | undefined)[] = [];
  for (const photo of [1, 2, 3]) {
    const bytes = new Uint8Array([photo]);
    expect(await ada.store.addBytes(`${photo}.jpg`, bytes, folderId)).toMatchObject([null, {}]);
    await settled();
    summaries.push((await helperIn(ada, folderId))?.answersOnTheWay);
  }
  expect(summaries).toEqual([0, 0, 0]);
  // Also after a restart, when nothing was written yet.
  const adaAgain = await startAgain(ada);
  await onTheWay(adaAgain, { folderId, count: 0 });
  const sam = await phoneOn(hub, "Sam");
  await joinAsMember(adaAgain.store, folderId, sam.store, shareKey);
  await onTheWay(adaAgain, { folderId, count: 1 });
  const macAgain = await startAgain(mac);
  await onTheWay(adaAgain, { folderId, count: 0 });
  // What it says by itself and what it says to Ada's word are under way.
  await settled();
  // Word with an older keyring: Sam's entry is not there.
  const isWord = (each: object) => "kind" in each && each.kind === "askers";
  const last = macAgain.sent.findLast(isWord) as Extract<FriendMessage, { kind: "askers" }>;
  const askers = last.askers.map((each: Asker) => ({ ...each, keyringVersion: 1 }));
  sendTo(macAgain, { to: adaAgain, message: { kind: "askers", askers } });
  await onTheWay(adaAgain, { folderId, count: 1 });
}, 60_000);

it("signs the yes again when the same ask comes back through the helper", async () => {
  const { ada, mac, zoe, zoeId, folderId, shareKey } = await askedWhileOff();
  await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 0 });
  await Promise.all([ada.stop(), mac.stop()]);
  // The helper has nothing left of it.
  const { fs, path, storageDir } = mac.deps;
  const saved = JSON.parse(savedFile(mac, "helping.json")) as Helping;
  const file = path.join(storageDir, "helping.json");
  fs.writeFileSync(file, JSON.stringify({ ...saved, asks: [] }));
  const macAgain = await startAgain(mac);
  const zoeAgain = await startAgain(zoe);
  await until(() => keptBy(macAgain).asks.includes(zoeId), "the same ask on the helper");
  await zoeAgain.stop();

  const adaAgain = await startAgain(ada);
  await until(() => keptBy(macAgain).answered.includes(zoeId), "the yes on the helper");
  await onTheWay(adaAgain, { folderId, count: 0 });
  expect(await requestsOn(adaAgain)).toEqual([]);
  await adaAgain.stop();
  const zoeLast = await startAgain(zoeAgain);
  await until(async () => {
    const { folders } = await zoeLast.store.folders();
    return folders.some((album) => album.shareKey === shareKey && album.role === "member");
  }, "the album on Zoe");
}, 60_000);

it("counts no yes of 2 days ago, and gives a new one when the asker still asks", async () => {
  const { ada, mac, zoe, zoeId, folderId, shareKey } = await askedWhileOff();
  await mac.stop();
  await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 1 });
  await until(() => choiceOf(ada).answers[0]?.letter !== undefined, "the yes to be signed");
  await ada.stop();
  setClocksAhead(YES_KEPT_MS);
  // The helper never got it, and still has the ask from before.
  const adaAlone = await startAgain(ada);
  await onTheWay(adaAlone, { folderId, count: 0 });
  await adaAlone.stop();
  const macAgain = await startAgain(mac);
  const adaAgain = await startAgain(adaAlone);
  await until(() => keptBy(macAgain).answered.includes(zoeId), "the new yes on the helper");
  await onTheWay(adaAgain, { folderId, count: 0 });

  // Nobody collects that one either.
  setClocksAhead(2 * YES_KEPT_MS);
  await adaAgain.stop();
  const macLater = await startAgain(macAgain);
  expect(keptBy(macLater).asks).toEqual([]);
  const zoeAgain = await startAgain(zoe);
  await until(() => keptBy(macLater).asks.includes(zoeId), "the ask on the helper once more");
  await settled();
  expect(keptBy(macLater).answered).toEqual([]);
  expect((await zoeAgain.store.folders()).asks).toMatchObject([{ status: "waiting" }]);
  await zoeAgain.stop();

  const adaLast = await startAgain(adaAgain);
  await until(() => keptBy(macLater).answered.includes(zoeId), "a yes that is new again");
  await onTheWay(adaLast, { folderId, count: 0 });
  await settled();
  const quiet = [adaLast.sent.length, macLater.sent.length];
  await new Promise((resolve) => setTimeout(resolve, 4_000));
  expect([adaLast.sent.length, macLater.sent.length]).toEqual(quiet);
  await adaLast.stop();
  const zoeLast = await startAgain(zoeAgain);
  await until(async () => {
    const { folders } = await zoeLast.store.folders();
    return folders.some((album) => album.shareKey === shareKey);
  }, "the album");
}, 90_000);

it.each<{ what: string; isLetIn: boolean }>([
  { what: "the link was turned off", isLetIn: true },
  { what: "the Admin blocked them", isLetIn: false },
])(
  "once $what, an old yes is followed by a new one: $isLetIn",
  async ({ what, isLetIn }) => {
    const { ada, mac, zoe, zoeId, folderId, shareKey } = await askedWhileOff();
    await mac.stop();
    await answer(ada, { folderId, approve: true });
    await until(() => choiceOf(ada).answers[0]?.letter !== undefined, "the yes to be signed");
    if (what === "the link was turned off") {
      expect(await ada.store.turnOffInvite(folderId)).toMatchObject([null, {}]);
    }
    await ada.stop();
    setClocksAhead(YES_KEPT_MS);
    const macAgain = await startAgain(mac);
    const isBlocked = (identity: string) => !isLetIn && identity === zoeId;
    const adaAgain = await startPhone(Object.assign(restarted(ada.deps), { isBlocked }));
    await meeting(adaAgain, macAgain);
    await until(() => adaAgain.events.some(({ event }) => event === "helper.askers"), "the ask");
    if (isLetIn) await until(() => keptBy(macAgain).answered.includes(zoeId), "the new yes");
    await settled();
    await onTheWay(adaAgain, { folderId, count: 0 });
    await settled();
    const quiet = [adaAgain.sent.length, macAgain.sent.length];
    await new Promise((resolve) => setTimeout(resolve, 4_000));
    expect([adaAgain.sent.length, macAgain.sent.length]).toEqual(quiet);
    expect(await helperIn(adaAgain, folderId)).toMatchObject({ answersOnTheWay: 0 });
    // Only her own phone can tell that she did not come, so until it is on the helper has no answer for her.
    expect(keptBy(macAgain)).toMatchObject({ asks: [zoeId], answered: isLetIn ? [zoeId] : [] });
    await adaAgain.stop();

    const zoeAgain = await startAgain(zoe);
    await meeting(zoeAgain, macAgain);
    if (isLetIn) {
      await until(async () => (await zoeAgain.store.folders()).folders.length === 1, "the album");
    } else {
      await settled();
      expect((await zoeAgain.store.folders()).asks).toMatchObject([{ status: "waiting" }]);
      const deps = Object.assign(restarted(adaAgain.deps), { isBlocked });
      const adaLast = await startPhone(deps);
      await until(async () => {
        return (await zoeAgain.store.folders()).asks[0]?.status === "declined";
      }, "the no");
      await adaLast.stop();
    }
    const { folders } = await zoeAgain.store.folders();
    expect(folders.map((album) => album.shareKey)).toEqual(isLetIn ? [shareKey] : []);
  },
  60_000,
);

it.each<{ what: string; helperHasYes: boolean }>([
  { what: "the helper is off", helperHasYes: false },
  { what: "the helper already has the yes", helperHasYes: true },
])(
  "after an unblock, a yes the Admin accepted before the block is not handed on: $what",
  async ({ helperHasYes }) => {
    const { ada, mac, zoe, zoeId, folderId } = await askedWhileOff();
    if (!helperHasYes) {
      await mac.stop();
    }
    await answer(ada, { folderId, approve: true });
    await until(() => choiceOf(ada).answers[0]?.letter !== undefined, "the yes to be signed");
    if (helperHasYes)
      await until(() => keptBy(mac).answered.includes(zoeId), "the yes on the helper");
    await ada.stop();

    // The yes ends first, then the block goes.
    const blocked = new Set<string>();
    const adaAgain = await startPhone(
      Object.assign(restarted(ada.deps), {
        isBlocked: (identity: string) => blocked.has(identity),
      }),
    );
    // The helper that has the yes is met before the unblock; the other one only after it.
    if (helperHasYes) await meeting(adaAgain, mac);
    blocked.add(zoeId);
    await adaAgain.store.blockEnding({ identity: zoeId });
    blocked.delete(zoeId);
    adaAgain.store.blocksChanged();
    const macAgain = helperHasYes ? mac : await startAgain(mac);
    if (!helperHasYes) await meeting(adaAgain, macAgain);
    await settled();
    await until(() => keptBy(macAgain).answered.length === 0, "the yes gone from the helper");
    await adaAgain.stop();

    const zoeAgain = await startAgain(zoe);
    await meeting(zoeAgain, macAgain);
    await settled();
    expect((await zoeAgain.store.folders()).folders).toEqual([]);
    await Promise.all([macAgain.stop(), zoeAgain.stop()]);
  },
  90_000,
);

it("keeps the yes on the helper until the asker's disk has it", async () => {
  const { ada, mac, zoe, zoeId, folderId, shareKey } = await askedWhileOff();
  await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 0 });
  await ada.stop();
  const deps = restarted(zoe.deps);
  const write = deps.fs.writeFileSync.bind(deps.fs);
  deps.fs.writeFileSync = () => {
    throw new Error("ENOSPC");
  };
  const zoeAgain = await startPhone(deps);
  await until(async () => {
    const { folders } = await zoeAgain.store.folders();
    return folders.some((album) => album.shareKey === shareKey);
  }, "the album on Zoe");
  await settled();
  expect(keptBy(mac)).toMatchObject({ asks: [zoeId], answered: [zoeId] });
  const shown = () =>
    zoeAgain.sent.some((each) => "kind" in each && each.kind === "membershipNote");
  expect(shown()).toBe(false);
  deps.fs.writeFileSync = write;
  await zoeAgain.store.setName("Zoe B");
  await until(() => keptBy(mac).asks.length === 0, "the helper to forget");
  await until(shown, "Zoe's note");
}, 60_000);

it("ends no ask for a note the Admin did not sign", async () => {
  const { ada, mac, zoe, zoeId, folderId } = await askedWhileOff();
  // Zoe's phone stays on for this, and gets nothing yet.
  mac.cut.drives.add(await ada.drives.keyOf(`keyring/${folderId}`));
  await answer(ada, { folderId, approve: true });
  const noteOnMac = () => {
    const { folders } = JSON.parse(savedFile(mac, "justus.json")) as {
      folders: { shareKey: string; notes?: Record<string, MembershipNote> }[];
    };
    return folders[0]?.notes?.[zoeId];
  };
  await until(() => noteOnMac() !== undefined, "Zoe's note on the helper");
  await ada.stop();
  const zoeAgain = await startAgain(zoe);
  await meeting(zoeAgain, mac);
  const kept = noteOnMac();
  if (kept === undefined) throw new Error("no note");
  const { signature } = kept;
  const [first] = signature;
  const forged = { ...kept, signature: `${first === "a" ? "b" : "a"}${signature.slice(1)}` };
  for (const each of [forged, kept]) {
    const note = wireTextOf(each, (key) => mac.drives.discoveryKeyOf(key));
    sendTo(zoeAgain, { to: mac, message: { kind: "membershipNote", note } });
    await settled();
    expect(keptBy(mac).asks).toEqual(each === forged ? [zoeId] : []);
  }
}, 60_000);

it("ends on the helper a yes that could not be written, also once it took in the asker's note", async () => {
  const { ada, mac, zoeId, folderId, link } = await askedWhileOff();
  const { driveKey = "" } = (await summaryOf(ada, folderId)) ?? {};
  const albumKey = albumKeyFor(ada.deps, { driveKey });
  const [openError, lists] = await ada.deps.drives.open(driveKey, { albumKey, timeoutMs: 1_000 });
  if (openError) throw openError;
  const put = lists.put.bind(lists);
  const noteOnMac = () => {
    const { folders } = JSON.parse(savedFile(mac, "justus.json")) as {
      folders: { notes?: Record<string, { state: string }> }[];
    };
    return folders[0]?.notes?.[zoeId]?.state;
  };
  lists.put = async (path: string, data: Uint8Array) => {
    if (path !== "/members.json") return put(path, data);
    // The disk is slow, and a message from the helper sends the answer meanwhile.
    const askers = [{ code: link.code, identity: zoeId }];
    sendTo(mac, { to: ada, message: { kind: "askers", askers } });
    await until(() => noteOnMac() === "in", "Zoe's note on the helper");
    throw new Error("disk full");
  };
  const [asked] = await requestsOn(ada);
  const shown = { askedBy: zoeId };
  const { requesterKey = "" } = asked ?? {};
  const [failed] = await ada.store.respond(folderId, requesterKey, true, "member", shown);
  expect(failed?.message).toContain("disk full");
  lists.put = put;
  await until(() => noteOnMac() === "out", "the helper to hear that it is over");
  await until(() => keptBy(mac).asks.length === 0, "the helper to drop the yes");
  expect(await helperIn(ada, folderId)).toMatchObject({ answersOnTheWay: 0 });
  // The ask still waits on Ada's phone, and a yes that works counts over the "out".
  await answer(ada, { folderId, approve: true });
  expect(savedFile(ada, "justus.json")).toContain('"state":"in"');
}, 60_000);

/** An ask `asker` signed for the Admin of `link`, that no Admin can open. */
async function unopenableAsk(
  asker: HelperPhone,
  link: { code: string; owner: string },
): Promise<Signed> {
  const sign: DriveStore["signAsIdentity"] = (message: Uint8Array) =>
    asker.drives.signAsIdentity(message);
  const text: AskText = {
    v: 1,
    from: identityOf(asker),
    to: link.owner,
    code: link.code,
    askedAt: Date.now(),
    outboxVersion: 1,
    name: "Eve",
    sealedKey: "0f".repeat(80),
    xwingKey: "1a".repeat(1216),
  };
  const [error, ask] = await writeAsk(sign, text);
  if (error) throw error;
  return ask;
}

function sendTo(from: HelperPhone, options: { to: HelperPhone; message: FriendMessage }): void {
  const { to, message } = options;
  for (const conn of connectionsWith(from, identityOf(to))) from.network.sendAnswer(conn, message);
}

it("takes asks, and word of whose asks are kept, from the helper only", async () => {
  const { hub, ada, mac, zoeId, folderId, shareKey, link } = await askedWhileOff();
  // Ben is a Collaborator in the same album.
  const ben = await phoneOn(hub, "Ben");
  await joinAsMember(ada.store, folderId, ben.store, shareKey);
  await meeting(ada, ben);
  sendTo(ben, { to: ada, message: { kind: "askers", askers: [] } });
  sendTo(ben, { to: ada, message: { kind: "ask", ...(await unopenableAsk(ben, link)) } });
  await until(() => ada.events.some(({ event }) => event === "helper.relayRefused"), "a refusal");
  await settled();
  const requests = await requestsOn(ada);
  expect(requests.map(({ requesterIdentity }) => requesterIdentity)).toEqual([zoeId]);
  // The answer cannot reach the helper whole, and Ben says that nobody waits any more.
  mac.cut.drives.add(await ada.drives.keyOf(`keyring/${folderId}`));
  await answer(ada, { folderId, approve: true });
  await until(() => mac.events.some(({ event }) => event === "helper.letter"), "the letter");
  sendTo(ben, { to: ada, message: { kind: "askers", askers: [] } });
  await settled();
  expect(await helperIn(ada, folderId)).toMatchObject({ answersOnTheWay: 1 });
  mac.cut.drives.clear();
  await onTheWay(ada, { folderId, count: 0 });
}, 60_000);

it("frees the place of an ask it cannot open", async () => {
  const { hub, ada, mac, link } = await world();
  await ada.stop();
  const eve = await phoneOn(hub, "Eve");
  eve.network.join(mac.drives.discoveryKeyOf(identityOf(mac)), { server: false });
  await meeting(eve, mac);
  sendTo(eve, { to: mac, message: { kind: "ask", ...(await unopenableAsk(eve, link)) } });
  await until(() => keptBy(mac).asks.length === 1, "the ask on the helper");
  await startAgain(ada);
  await until(() => keptBy(mac).asks.length === 0, "the helper to drop it");
}, 60_000);

it("tells somebody through the helper that the link is off, and keeps an answer that was given", async () => {
  const { hub, ada, mac, zoeId, folderId, link } = await askedWhileOff();
  mac.cut.drives.add(await ada.drives.keyOf(`keyring/${folderId}`));
  await answer(ada, { folderId, approve: true });
  const eve = await phoneOn(hub, "Eve");
  const eveId = identityOf(eve);
  await eve.store.ask(link);
  await until(() => keptBy(mac).asks.length === 2, "both asks on the helper");
  await until(async () => (await requestsOn(ada)).length === 1, "Eve's ask on Ada");
  await eve.stop();
  expect(await ada.store.turnOffInvite(folderId)).toMatchObject([null, {}]);
  await until(() => keptBy(mac).answered.includes(eveId), "the answer for Eve");
  expect(keptBy(mac).asks.sort()).toEqual([zoeId, eveId].sort());
  mac.cut.drives.clear();
  await onTheWay(ada, { folderId, count: 0 });
  await ada.stop();
  const eveAgain = await startAgain(eve);
  await until(async () => {
    return (await eveAgain.store.folders()).asks[0]?.status === "linkOff";
  }, "Eve to hear it");
  await until(() => !keptBy(mac).asks.includes(eveId), "the helper to forget her ask");
}, 60_000);

it("counts no answer when a link is turned off while the helper is off, and hands it the news later", async () => {
  const { ada, mac, zoe, zoeId, folderId } = await askedWhileOff();
  await mac.stop();
  expect(await ada.store.turnOffInvite(folderId)).toMatchObject([null, {}]);
  await until(() => savedFile(ada, "helper.json").includes('"linkOff"'), "the answer to be owed");
  await settled();
  expect(await helperIn(ada, folderId)).toMatchObject({ answersOnTheWay: 0 });
  const macAgain = await startAgain(mac);
  await until(() => keptBy(macAgain).answered.includes(zoeId), "the news on the helper");
  await ada.stop();
  const zoeAgain = await startAgain(zoe);
  await until(async () => {
    return (await zoeAgain.store.folders()).asks[0]?.status === "linkOff";
  }, "Zoe to hear it");
}, 60_000);

it("counts no answer for somebody the Admin's own phone let in while the helper is off", async () => {
  const { ada, mac, zoe, folderId } = await askedWhileOff();
  await mac.stop();
  await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 1 });
  const zoeAgain = await startAgain(zoe);
  await until(async () => (await zoeAgain.store.folders()).folders.length === 1, "the album");
  await onTheWay(ada, { folderId, count: 0 });
  // Also when the helper brings the same ask again.
  await meeting(ada, await startAgain(mac));
  await settled();
  expect(await helperIn(ada, folderId)).toMatchObject({ answersOnTheWay: 0 });
}, 60_000);

it("keeps the helper, and the asks on it, for an album that is locked at the start", async () => {
  const { ada, mac, zoeId, folderId } = await askedWhileOff();
  await ada.stop();
  const { fs, path, storageDir } = ada.deps;
  const file = path.join(storageDir, "justus.json");
  const saved = JSON.parse(savedFile(ada, "justus.json")) as { folders: object[] };
  const albumKeys = [{ id: "not-a-key-id", key: "damaged" }];
  const folders = saved.folders.map((each) => ({ ...each, albumKeys }));
  fs.writeFileSync(file, JSON.stringify({ ...saved, folders }));

  const adaAgain = await startAgain(ada);
  const [refused] = await adaAgain.store.addBytes("a.jpg", new Uint8Array([1]), folderId);
  expect(refused?.message).toContain("locked");
  await meeting(adaAgain, mac);
  await settled();
  await settled();
  expect(keptBy(mac)).toMatchObject({ admins: [identityOf(ada)], asks: [zoeId] });
  expect(await helperIn(adaAgain, folderId)).toMatchObject({ identity: identityOf(mac) });
}, 60_000);

it("ends the choice when the helper becomes a Viewer in the only album", async () => {
  const { ada, mac, folderId } = await world();
  const { key = "" } = (await helperIn(ada, folderId)) ?? {};
  expect(await ada.store.makeViewer(folderId, key)).toEqual([null, { ok: true }]);
  await until(() => choiceOf(ada).helper === undefined, "the choice to end");
  await until(() => keptBy(mac).admins.length === 0, "the helper to hear it");
  expect(await summaryOf(ada, folderId)).not.toHaveProperty("helper");
  expect((await ada.store.setHelper({ identity: identityOf(mac) }))[0]).not.toBeNull();
}, 60_000);

it.each<[string, (scene: Awaited<ReturnType<typeof askedWhileOff>>) => Promise<unknown>]>([
  ["the switch is turned off", ({ ada }) => ada.store.setHelper({ identity: null })],
  [
    "the helper is removed",
    async ({ ada, mac, folderId }) => {
      const { identities = [] } = (await summaryOf(ada, folderId)) ?? {};
      const place = identities.find((each: { identity: string }) => {
        return each.identity === identityOf(mac);
      });
      return ada.store.removeMember(folderId, place?.key ?? "");
    },
  ],
  ["the album is deleted", ({ ada, folderId }) => ada.store.deleteAlbum(folderId)],
])(
  "clears everything once %s",
  async (_what, end) => {
    const scene = await askedWhileOff();
    const { ada, mac, zoe, zoeId, folderId, shareKey } = scene;
    await answer(ada, { folderId, approve: true });
    await until(() => keptBy(mac).answered.includes(zoeId), "the answer on the helper");
    expect(await end(scene)).toMatchObject([null, {}]);
    await until(() => keptBy(mac).asks.length + keptBy(mac).admins.length === 0, "the helper");
    expect(await helperIn(ada, folderId)).toBeUndefined();
    await until(() => {
      const { helper, answers } = choiceOf(ada);
      return helper === undefined && answers.length === 0;
    }, "Ada to have no helper");
    await ada.stop();
    const zoeAgain = await startAgain(zoe);
    await settled();
    expect((await zoeAgain.store.folders()).folders.map((album) => album.shareKey)).not.toContain(
      shareKey,
    );
  },
  60_000,
);

it("counts no answer for somebody removed again while the helper is off", async () => {
  const { ada, mac, folderId } = await askedWhileOff();
  await mac.stop();
  const key = await answer(ada, { folderId, approve: true });
  await onTheWay(ada, { folderId, count: 1 });
  expect(await ada.store.removeMember(folderId, key)).toMatchObject([null, {}]);
  await onTheWay(ada, { folderId, count: 0 });
}, 60_000);

it("tells the helper later that it is over when it was off at the switch", async () => {
  const { ada, mac, zoeId } = await askedWhileOff();
  await mac.stop();
  expect(await ada.store.setHelper({ identity: null })).toEqual([null, { ok: true }]);
  expect(await requestsOn(ada)).toEqual([]);
  const adaAgain = await startAgain(ada);
  const macAgain = await startAgain(mac);
  expect(keptBy(macAgain).asks).toEqual([zoeId]);
  await until(() => keptBy(macAgain).admins.length === 0, "the helper to hear it");
  expect(keptBy(macAgain).asks).toEqual([]);
  expect(choiceOf(adaAgain).helper).toBeUndefined();
  await until(() => choiceOf(adaAgain).past.length === 0, "Ada to know");
}, 60_000);

it("goes on through another helper, and leaves nothing with the one before", async () => {
  const before = await world();
  const pad = await phoneOn(before.hub, "Pad");
  await joinAsMember(before.ada.store, before.folderId, pad.store, before.shareKey);
  const { ada, mac, zoe, zoeId, folderId, shareKey } = await askedWhileOff(before);
  await meeting(ada, pad);
  await name(ada, { helper: pad, folderId });
  await until(() => keptBy(mac).admins.length === 0, "the first helper to hear it");
  expect(keptBy(mac).asks).toEqual([]);
  await until(() => choiceOf(ada).past.length === 0, "Ada to know");
  expect(choiceOf(ada)).toEqual({ helper: identityOf(pad), past: [], answers: [] });
  await ada.stop();

  // Her ask still waits, and goes to the second one.
  const zoeAgain = await startAgain(zoe);
  await until(() => keptBy(pad).asks.includes(zoeId), "the ask on the second helper");
  await zoeAgain.stop();
  const adaAgain = await startAgain(ada);
  await until(async () => (await requestsOn(adaAgain)).length === 1, "the ask on Ada");
  await answer(adaAgain, { folderId, approve: true });
  await onTheWay(adaAgain, { folderId, count: 0 });
  expect(keptBy(pad).answered).toEqual([zoeId]);
  expect(keptBy(mac)).toEqual({ admins: [], asks: [], answered: [] });
  await adaAgain.stop();
  const zoeLast = await startAgain(zoeAgain);
  await until(async () => {
    const { folders } = await zoeLast.store.folders();
    return folders.some((album) => album.shareKey === shareKey);
  }, "the album");
}, 60_000);

it("goes on for everybody when each is Admin, helper and asker at once", async () => {
  const { hub, ada, mac, folderId, link } = await world();
  // Mac is Admin of its own album, with Ada as its helper. Zoe has a helper of her own.
  const work = await albumOf(mac, { name: "Work", members: [ada] });
  await name(mac, { helper: ada, folderId: work.folderId });
  const [zoe, pad] = await Promise.all([phoneOn(hub, "Zoe"), phoneOn(hub, "Pad")]);
  const own = await albumOf(zoe, { name: "Home", members: [pad] });
  await name(zoe, { helper: pad, folderId: own.folderId });
  // Pad has an album with Mac in it, so two Admins have the same helper.
  const pads = await albumOf(pad, { name: "Pads", members: [mac] });
  await name(pad, { helper: mac, folderId: pads.folderId });
  expect(keptBy(mac).admins.sort()).toEqual([identityOf(ada), identityOf(pad)].sort());

  await ada.stop();
  await zoe.store.ask(link);
  await zoe.store.ask(work.link);
  const zoeId = identityOf(zoe);
  await until(() => keptBy(mac).asks.includes(zoeId), "the ask for Trip on Mac");
  await until(async () => (await requestsOn(mac)).length === 1, "the ask for Work on Mac");
  await answer(mac, { folderId: work.folderId, approve: true });
  await until(async () => (await zoe.store.folders()).folders.length === 2, "Work on Zoe");
  await zoe.stop();

  const adaAgain = await startAgain(ada);
  await until(async () => (await requestsOn(adaAgain)).length === 1, "the ask for Trip on Ada");
  await answer(adaAgain, { folderId, approve: true });
  await onTheWay(adaAgain, { folderId, count: 0 });
  await adaAgain.stop();
  const zoeAgain = await startAgain(zoe);
  await until(async () => (await zoeAgain.store.folders()).folders.length === 3, "Trip on Zoe");
  expect(await helperIn(mac, work.folderId)).toMatchObject({ identity: identityOf(ada) });
}, 90_000);

it("names only a Collaborator in an own album, and nobody by itself", async () => {
  const hub = createFakeHub();
  const [ada, mac, eve] = await Promise.all([
    phoneOn(hub, "Ada"),
    phoneOn(hub, "Mac"),
    phoneOn(hub, "Eve"),
  ]);
  const { folderId } = await albumOf(ada, { name: "Trip", members: [mac] });
  for (const identity of ["no key", identityOf(ada), identityOf(eve)]) {
    expect((await ada.store.setHelper({ identity }))[0]).not.toBeNull();
  }
  // Mac is no Admin of the album.
  expect((await mac.store.setHelper({ identity: identityOf(ada) }))[0]).not.toBeNull();
  expect(await ada.store.setHelper({ identity: null })).toEqual([null, { ok: true }]);
  await settled();
  expect(await summaryOf(ada, folderId)).not.toHaveProperty("helper");
  expect([ada, mac].map((phone) => savedFile(phone, "helper.json"))).toEqual(["", ""]);
  const kinds = [ada, mac].flatMap(({ sent }) =>
    sent.map((message) => ("kind" in message ? message.kind : "")),
  );
  expect(kinds).not.toContain("help");
}, 40_000);
