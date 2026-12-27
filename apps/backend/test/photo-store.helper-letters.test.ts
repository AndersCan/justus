/** What a helper and an asker make of the Admin's letters, on fakes. Real phones: `p2p-helper-letters.e2e.test.ts`. */
import { afterEach, expect, it } from "vite-plus/test";
import { wireTextOf } from "../src/albums/keep-notes.ts";
import { makeNote, parseNote } from "../src/albums/membership-note.ts";
import { type Helping, isHandedOn, YES_KEPT_MS } from "../src/membership/helping.ts";
import { type LetterText, writeLetter } from "../src/membership/letters.ts";
import type { Signed } from "../src/membership/records.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { joinAsMember, peerPhone, restarted } from "./fakes/fake-store-deps.ts";
import { createFakeHub, setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  type HelperPhone,
  meeting,
  phoneOn,
  savedFile,
  setClocksAhead,
  settled,
  startAgain,
  startPhone,
  stopAll,
  until,
} from "./fakes/helper-phones.ts";
import { connectionsWith, giveLetter, identityOf, nameHelper, yesTo } from "./help-messages.ts";

afterEach(stopAll);

/** For each ask: whether it has an answer the helper can hand on. */
function keptMarks(mac: HelperPhone): (boolean | undefined)[] {
  // Throws while there is no file: that a phone saved nothing shows nothing about what it keeps.
  const { asks = [] }: Partial<Helping> = JSON.parse(savedFile(mac, "helping.json"));
  return asks.map(({ letter }) => letter && isHandedOn(letter));
}

/** Ada has let Zoe in, who asked through Mac too. Nobody gave Mac the letter yet. */
async function letIn() {
  const hub = createFakeHub();
  const [ada, mac, zoe] = await Promise.all([
    phoneOn(hub, "Ada"),
    phoneOn(hub, "Mac"),
    phoneOn(hub, "Zoe"),
  ]);
  const [error, created] = await ada.store.createFolder("Trip");
  if (error) throw error;
  const { id: folderId, shareKey, invite } = created.folder;
  await joinAsMember(ada.store, folderId, mac.store, shareKey);
  await meeting(ada, mac);
  await nameHelper(ada, { helper: identityOf(mac) });
  await settled();
  const link = { code: invite?.code ?? "", owner: identityOf(ada) };
  const accepted = await acceptThrough({ ada, mac, zoe, folderId, link });
  return { hub, ada, mac, zoe, folderId, shareKey, link, ...accepted };
}

interface AcceptOptions {
  ada: HelperPhone;
  mac: HelperPhone;
  /** Goes off once she asked. */
  zoe: HelperPhone;
  folderId: string;
  link: { code: string; owner: string };
}

/** Zoe asks, and Ada says yes to her once she is off. */
async function acceptThrough({ ada, mac, zoe, folderId, link }: AcceptOptions) {
  await zoe.store.ask(link);
  await until(async () => (await ada.store.requests()).requests.length === 1, "the ask on Ada");
  const [asked] = (await ada.store.requests()).requests;
  const { requesterKey: key = "", requestedAt: askedAt = 0 } = asked ?? {};
  const isOnMac = () => savedFile(mac, "helping.json").includes(`"askedAt":${askedAt}`);
  await until(isOnMac, "the ask on the helper");
  await zoe.stop();
  expect(await ada.store.respond(folderId, key, true)).toEqual([null, { ok: true }]);
  const zoeId = identityOf(zoe);
  let yes: LetterText | undefined;
  await until(async () => {
    const saved = savedFile(ada, "justus.json");
    const people = { asker: zoeId, helper: identityOf(mac) };
    yes = await yesTo(ada, { saved, folderId, ...people, key, askedAt }).catch(() => undefined);
    return yes?.answer.answer === "accepted" && yes.answer.note?.includes('"in"') === true;
  }, "Ada's notes");
  if (yes === undefined) throw new Error("no letter");
  return { yes, zoeId, key };
}

type Scene = Awaited<ReturnType<typeof letIn>>;

function give({ ada, mac }: Pick<Scene, "ada" | "mac">, text: LetterText): Promise<Signed> {
  return giveLetter(ada, { helper: identityOf(mac), text });
}

/** `text` signed on `phone`, whoever that is. */
async function signedOn(phone: HelperPhone, text: LetterText): Promise<Signed> {
  const sign: DriveStore["signAsIdentity"] = (message: Uint8Array) =>
    phone.drives.signAsIdentity(message);
  const [error, letter] = await writeLetter(sign, text);
  if (error) throw error;
  return letter;
}

async function askStates(phone: HelperPhone): Promise<string[]> {
  return (await phone.store.folders()).asks.map(({ status }) => status);
}

/** Zoe is back while Ada is off, and Mac's phone sends her `letters`, whatever its own rules say. */
async function sentBy(scene: Scene, letters: Signed[]) {
  const { ada, mac, zoe } = scene;
  await ada.stop();
  const zoeAgain = await startAgain(zoe);
  await meeting(mac, zoeAgain);
  await settled();
  for (const letter of letters) {
    for (const conn of connectionsWith(mac, scene.zoeId)) {
      mac.network.sendAnswer(conn, { kind: "letter", ...letter });
    }
  }
  await settled();
  return zoeAgain;
}

it("lets nobody in on a letter that is not the Admin's answer to the ask that waits", async () => {
  const scene = await letIn();
  const { ada, mac, yes } = scene;
  const genuine = await signedOn(ada, yes);
  const letters = await Promise.all([
    // Made by the helper.
    signedOn(mac, yes),
    // From an earlier ask, for somebody else, through another link and for another drive.
    signedOn(ada, { ...yes, askedAt: yes.askedAt - 1 }),
    signedOn(ada, { ...yes, to: identityOf(mac) }),
    signedOn(ada, { ...yes, answer: { ...yes.answer, code: "ab".repeat(32) } }),
    signedOn(ada, { ...yes, key: "cd".repeat(32) }),
  ]);
  // Changed on the way.
  letters.push({ ...genuine, text: genuine.text.replace("accepted", "declined") });
  const zoeAgain = await sentBy(scene, letters);
  expect(await askStates(zoeAgain)).toEqual(["waiting"]);
  // The same phone takes the real one.
  for (const conn of connectionsWith(mac, scene.zoeId)) {
    mac.network.sendAnswer(conn, { kind: "letter", ...genuine });
  }
  await until(async () => (await zoeAgain.store.folders()).folders.length === 1, "the album");
}, 40_000);

it("closes the ask on a No from the helper, who then forgets it", async () => {
  const scene = await letIn();
  const { ada, mac, zoe, yes } = scene;
  const { code } = yes.answer;
  await give(scene, { ...yes, answer: { code, answer: "declined", askedAt: yes.askedAt } });
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  await ada.stop();
  const macAgain = await startAgain(mac);
  const zoeAgain = await startAgain(zoe);
  await until(async () => (await askStates(zoeAgain))[0] === "declined", "the No");
  await until(() => keptMarks(macAgain).length === 0, "the helper to forget");
}, 40_000);

it("forgets the ask of a guest the Admin's own phone let in, also one who came while it was off", async () => {
  const scene = await letIn();
  const { ada, mac, zoe, yes, shareKey } = scene;
  await give(scene, yes);
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  await mac.stop();
  const zoeAgain = await startAgain(zoe);
  await until(async () => {
    const { folders } = await zoeAgain.store.folders();
    return folders.some((album) => album.shareKey === shareKey);
  }, "the album");
  expect(await askStates(zoeAgain)).toEqual([]);
  await ada.stop();
  expect(keptMarks(mac)).toEqual([true]);
  const macAgain = await startAgain(mac);
  await until(() => keptMarks(macAgain).length === 0, "the helper to forget");
}, 40_000);

it("holds a yes back while an entry of the keyring is not on the helper", async () => {
  const scene = await letIn();
  const { ada, mac, yes, folderId } = scene;
  mac.cut.drives.add(await ada.drives.keyOf(`keyring/${folderId}`));
  await give(scene, yes);
  await settled();
  expect(keptMarks(mac)).toEqual([false]);
  await ada.stop();
  const zoeAgain = await startAgain(scene.zoe);
  await meeting(mac, zoeAgain);
  await settled();
  expect(await askStates(zoeAgain)).toEqual(["waiting"]);
  expect(mac.sent.some((message) => "kind" in message && message.kind === "letter")).toBe(false);
}, 40_000);

it("hands on nothing of a yes to somebody the Admin removed since", async () => {
  const scene = await letIn();
  const { ada, mac, zoe, yes, folderId, key } = scene;
  const letter = await give(scene, yes);
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  expect(await ada.store.removeMember(folderId, key)).toMatchObject([null, {}]);
  await until(() => keptMarks(mac).length === 0, "the helper to forget");
  await give(scene, yes);
  await settled();
  const zoeAgain = await sentBy({ ...scene, zoe }, [letter]);
  expect((await zoeAgain.store.folders()).folders).toEqual([]);
}, 40_000);

async function addPhoto(phone: HelperPhone, options: { name: string; folderId: string }) {
  const { name, folderId } = options;
  const { fs, path, cacheDir } = phone.deps;
  const file = path.join(cacheDir, name);
  fs.writeFileSync(file, new TextEncoder().encode(`bytes of ${name}`));
  expect((await phone.store.add(file, name, folderId))[0]).toBeNull();
}

async function photosOn(phone: HelperPhone): Promise<string[]> {
  return (await phone.store.list())
    .map(({ name }) => name)
    .toSorted((one, other) => one.localeCompare(other));
}

/** Off, and nothing reaches its drives: a fake phone that only stops still gets what the others write. */
async function offline(phone: HelperPhone): Promise<void> {
  await phone.stop();
  const { hub, node } = phone.deps;
  setFakeNodeConnected({ hub, node, connected: false });
}

function onlineAgain(phone: HelperPhone): Promise<HelperPhone> {
  const { hub, node } = phone.deps;
  setFakeNodeConnected({ hub, node, connected: true });
  return startAgain(phone);
}

/** The keys that open the album's files, as this phone saved them. */
function albumKeysOn(phone: HelperPhone): unknown[] {
  const { folders }: { folders: { albumKeys?: unknown[] }[] } = JSON.parse(
    savedFile(phone, "justus.json"),
  );
  return folders.flatMap(({ albumKeys = [] }) => albumKeys);
}

it.each(["is in the album", "has her yes still on the helper"])(
  "shows somebody who %s nothing from after a Remove the helper has not heard of",
  async (where) => {
    const scene = await letIn();
    const { ada, mac, zoe, yes, folderId, key } = scene;
    await addPhoto(ada, { name: "before.jpg", folderId });
    await until(async () => (await photosOn(mac)).length === 1, "the photo on the helper");
    await give(scene, yes);
    await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
    if (where === "is in the album") {
      const zoeIn = await startAgain(zoe);
      await until(async () => (await photosOn(zoeIn)).length === 1, "the photo on Zoe's");
      await offline(zoeIn);
    }
    const keys = albumKeysOn(mac);
    expect(keys).toHaveLength(1);
    await offline(mac);
    expect(await ada.store.removeMember(folderId, key)).toMatchObject([null, {}]);
    await addPhoto(ada, { name: "after.jpg", folderId });
    expect(await photosOn(ada)).toEqual(["after.jpg", "before.jpg"]);
    await offline(ada);

    const [macAgain, zoeAgain] = await Promise.all([onlineAgain(mac), onlineAgain(zoe)]);
    await meeting(macAgain, zoeAgain);
    await until(async () => (await photosOn(zoeAgain)).length === 1, "the photo from before");
    await settled();
    expect(await photosOn(zoeAgain)).toEqual(["before.jpg"]);
    expect(albumKeysOn(zoeAgain)).toEqual(keys);

    // With the Admin back, the helper has the new photo and drops her ask, and her app shows no album.
    await onlineAgain(ada);
    await until(async () => (await photosOn(macAgain)).length === 2, "the new photo on the helper");
    await until(async () => {
      return (await zoeAgain.store.folders()).folders[0]?.notice?.kind === "removed";
    }, "the Remove on Zoe's");
    await until(() => keptMarks(macAgain).length === 0, "the helper to forget");
    expect(await photosOn(zoeAgain)).toEqual([]);
  },
  60_000,
);

it("lets nobody in on a yes of 2 days ago, also when the helper was off since, and the Admin's phone still does", async () => {
  const scene = await letIn();
  const { ada, mac, zoe, yes } = scene;
  await give(scene, yes);
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  await Promise.all([ada.stop(), mac.stop()]);
  setClocksAhead(YES_KEPT_MS);
  const macAgain = await startAgain(mac);
  expect(keptMarks(macAgain)).toEqual([]);
  const zoeAgain = await startAgain(zoe);
  // Her phone asks the helper again, and waits.
  await until(() => keptMarks(macAgain).length === 1, "the ask on the helper");
  await settled();
  expect(keptMarks(macAgain)).toEqual([undefined]);
  expect(await askStates(zoeAgain)).toEqual(["waiting"]);
  await startAgain(ada);
  await until(async () => (await zoeAgain.store.folders()).folders.length === 1, "the album");
  await until(() => keptMarks(macAgain).length === 0, "the helper to forget");
}, 40_000);

it.each(["2 days are over", "it hears of a Remove"])(
  "lets nobody in through a helper with a full disk once %s",
  async (what) => {
    const scene = await letIn();
    const { ada, mac, zoe, yes, folderId, key } = scene;
    await give(scene, yes);
    await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
    const { fs } = mac.deps;
    const write = fs.writeFileSync.bind(fs);
    fs.writeFileSync = () => {
      throw new Error("ENOSPC");
    };
    if (what === "2 days are over") setClocksAhead(YES_KEPT_MS);
    else expect(await ada.store.removeMember(folderId, key)).toMatchObject([null, {}]);
    await settled();
    await ada.stop();
    const zoeAgain = await startAgain(zoe);
    await meeting(mac, zoeAgain);
    await settled();
    expect(await askStates(zoeAgain)).toEqual(["waiting"]);
    expect(mac.sent.filter((each) => "kind" in each && each.kind === "letter")).toEqual([]);
    // The file still has the yes: nothing went by what was saved.
    expect(keptMarks(mac)).toEqual([true]);
    fs.writeFileSync = write;
  },
  40_000,
);

it("lets somebody in on a yes of almost 2 days ago, who stays in", async () => {
  const scene = await letIn();
  const { ada, mac, zoe, yes } = scene;
  await give(scene, yes);
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  await Promise.all([ada.stop(), mac.stop()]);
  setClocksAhead(YES_KEPT_MS - 60_000);
  await startAgain(mac);
  const zoeAgain = await startAgain(zoe);
  await until(async () => (await zoeAgain.store.folders()).folders.length === 1, "the album");
  setClocksAhead(YES_KEPT_MS + 60_000);
  const zoeLast = await startAgain(zoeAgain);
  await settled();
  const { folders } = await zoeLast.store.folders();
  expect(folders).toHaveLength(1);
  expect(folders[0]).not.toHaveProperty("notice");
}, 40_000);

it("still takes the album more than 2 days after a yes that came in time", async () => {
  const scene = await letIn();
  const { ada, mac, yes, zoeId, folderId } = scene;
  const letter = await signedOn(ada, yes);
  const keyring = await ada.drives.keyOf(`keyring/${folderId}`);
  const zoeAgain = await sentBy(scene, []);
  // The keys do not reach her while she is on.
  const open = zoeAgain.drives.open.bind(zoeAgain.drives);
  zoeAgain.drives.open = (key, options) => {
    return key === keyring ? Promise.resolve([new Error("not here"), null]) : open(key, options);
  };
  const [conn = 0] = connectionsWith(mac, zoeId);
  mac.network.sendAnswer(conn, { kind: "letter", ...letter });
  await until(async () => {
    return (await zoeAgain.store.folders()).asks[0]?.accepted === "gettingAlbum";
  }, "the yes");
  await zoeAgain.stop();
  setClocksAhead(YES_KEPT_MS + 60_000);
  const zoeLast = await startAgain(zoeAgain);
  await until(async () => (await zoeLast.store.folders()).folders.length === 1, "the album");
  expect(await askStates(zoeLast)).toEqual([]);
}, 40_000);

it("goes by the newest letter, whatever comes after it", async () => {
  const scene = await letIn();
  const { ada, yes } = scene;
  // No phone has this keyring, so the album stays closed.
  const unopened = { ...yes, answer: { ...yes.answer, keyring: "ef".repeat(32) } };
  const { answeredAt, askedAt } = yes;
  const refusal = { code: yes.answer.code, answer: "declined", askedAt } as const;
  const [first, older, newer] = await Promise.all([
    signedOn(ada, unopened),
    signedOn(ada, { ...yes, answeredAt: answeredAt - 1, answer: refusal }),
    signedOn(ada, { ...yes, answeredAt: answeredAt + 1, answer: refusal }),
  ]);
  const zoeAgain = await sentBy(scene, [first, older]);
  // Let in, and still without the album.
  expect((await zoeAgain.store.folders()).asks).toMatchObject([{ accepted: "gettingAlbum" }]);
  for (const conn of connectionsWith(scene.mac, scene.zoeId)) {
    scene.mac.network.sendAnswer(conn, { kind: "letter", ...newer });
  }
  await until(async () => (await askStates(zoeAgain))[0] === "declined", "the newer answer");
}, 40_000);

/** Zoe came into the album, was removed, and is on; Mac heard of it. `oldNote` is her "in" from before. */
async function removedAgain() {
  const scene = await letIn();
  const { ada, mac, zoe, folderId, key, shareKey, yes } = scene;
  if (yes.answer.answer !== "accepted") throw new Error("no yes");
  const { note: oldNote = "" } = yes.answer;
  const zoeAgain = await startAgain(zoe);
  const album = async (phone: HelperPhone) => {
    const { folders } = await phone.store.folders();
    return folders.find((each) => each.shareKey === shareKey);
  };
  await until(async () => (await album(zoeAgain)) !== undefined, "the album");
  expect(await ada.store.removeMember(folderId, key)).toMatchObject([null, {}]);
  const isOutOnMac = () => savedFile(mac, "justus.json").includes('"state":"out"');
  await until(isOutOnMac, "the Remove on the helper");
  const isGone = async () => (await album(zoeAgain))?.notice?.kind === "removed";
  await until(isGone, "the Remove on Zoe's");
  return { ...scene, zoe: zoeAgain, album, oldNote };
}

interface NewerNoteOptions {
  text: string | undefined;
  shareKey: string;
}

/** What the note in `text` says, signed by `admin` once more. */
async function newerNote(admin: HelperPhone, options: NewerNoteOptions): Promise<string> {
  const { text, shareKey } = options;
  const [parseError, before] = parseNote(text);
  if (parseError) throw parseError;
  const claim = { ...before, album: shareKey, counter: before.counter + 1 };
  const [error, note] = await makeNote(claim, {
    sign: (message) => admin.drives.signAsIdentity(message),
  });
  if (error) throw error;
  return wireTextOf(note, (driveKey) => admin.drives.discoveryKeyOf(driveKey));
}

it("hands on the yes to somebody let in again after a Remove", async () => {
  const scene = await removedAgain();
  const { ada, mac, zoe, folderId, link, album } = scene;
  const old = await signedOn(ada, scene.yes);
  const { yes } = await acceptThrough({ ada, mac, zoe, folderId, link });
  await give(scene, yes);
  // The next message comes before the helper looked at what the yes needs.
  await nameHelper(ada, { helper: identityOf(mac) });
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  const zoeLast = await sentBy(scene, [old]);
  await until(async () => {
    const back = await album(zoeLast);
    return back !== undefined && back.notice === undefined;
  }, "the album again");
}, 60_000);

/** An album of Zoe's own with Mac in it, so her phone has notes to give the helper. */
async function shareHome({ zoe, mac }: Pick<Scene, "zoe" | "mac">): Promise<void> {
  const [error, home] = await zoe.store.createFolder("Home");
  if (error) throw error;
  await joinAsMember(zoe.store, home.folder.id, mac.store, home.folder.shareKey);
}

/** One more connection says it is `identity` and never proves it: `phone` takes seconds to give them notes. */
function slowNotes(phone: HelperPhone, options: { hub: Scene["hub"]; identity: string }): void {
  const { hub, identity } = options;
  const unproven = peerPhone(hub, { identityKey: identity });
  unproven.meet(phone.drives.discoveryKeyOf(identityOf(phone)));
}

it("keeps to a No that arrives while the yes before it is taken in", async () => {
  const scene = await removedAgain();
  const { hub, ada, mac, zoe, zoeId, folderId, shareKey, link } = scene;
  await shareHome({ zoe, mac });
  const { yes } = await acceptThrough({ ada, mac, zoe, folderId, link });
  const { askedAt, answeredAt } = yes;
  // News to Zoe's phone, so it gives the helper its notes before it takes the yes.
  const helperNote = await newerNote(ada, { text: yes.helperNote, shareKey });
  const refusal = { code: yes.answer.code, answer: "declined", askedAt } as const;
  const [first, newer] = await Promise.all([
    signedOn(ada, { ...yes, helperNote }),
    signedOn(ada, { ...yes, answeredAt: answeredAt + 1, answer: refusal }),
  ]);
  const zoeAgain = await sentBy(scene, []);
  slowNotes(zoeAgain, { hub, identity: identityOf(mac) });
  const [conn = 0] = connectionsWith(mac, zoeId);
  mac.network.sendAnswer(conn, { kind: "letter", ...first });
  await settled();
  expect(await askStates(zoeAgain)).toEqual(["waiting"]);
  mac.network.sendAnswer(conn, { kind: "letter", ...newer });
  await until(async () => (await askStates(zoeAgain))[0] === "declined", "the No");
  await until(() => {
    return zoeAgain.events.some(({ event }) => event === "helper.answerRefused");
  }, "the end of the yes");
  expect(await askStates(zoeAgain)).toEqual(["declined"]);
}, 60_000);

it("tells nobody that it is in before that is saved, also when the disk fills while it tells the rest", async () => {
  const scene = await removedAgain();
  const { hub, ada, mac, zoe, zoeId, folderId, shareKey, link } = scene;
  await shareHome({ zoe, mac });
  const { yes } = await acceptThrough({ ada, mac, zoe, folderId, link });
  const letter = await signedOn(ada, yes);
  const note = await newerNote(ada, { text: yes.helperNote, shareKey });
  // Home comes first, so the notes of the album that lets her in wait for those of Home.
  const { fs, path, storageDir } = zoe.deps;
  const before = JSON.parse(savedFile(zoe, "justus.json")) as { folders: { name: string }[] };
  const folders = before.folders.toSorted((one, other) => one.name.localeCompare(other.name));
  expect(folders.map((each) => each.name)).toEqual(["Home", "Trip"]);
  fs.writeFileSync(path.join(storageDir, "justus.json"), JSON.stringify({ ...before, folders }));
  const zoeAgain = await sentBy(scene, []);
  slowNotes(zoeAgain, { hub, identity: identityOf(mac) });
  const [conn = 0] = connectionsWith(mac, zoeId);
  mac.network.sendAnswer(conn, { kind: "membershipNote", note });
  await settled();
  const { fs: zoesFiles } = zoeAgain.deps;
  const write = zoesFiles.writeFileSync.bind(zoesFiles);
  zoesFiles.writeFileSync = () => {
    throw new Error("ENOSPC");
  };
  const { length } = zoeAgain.sent;
  mac.network.sendAnswer(conn, { kind: "letter", ...letter });
  const album = zoeAgain.drives.discoveryKeyOf(shareKey);
  function isToldIn(): boolean {
    return zoeAgain.sent.slice(length).some((message) => {
      if (!("kind" in message) || message.kind !== "membershipNote") return false;
      const [, said] = parseNote(message.note);
      return said?.album === album && said.identity === zoeId && said.state === "in";
    });
  }
  // Longer than the notes of Home take.
  await new Promise((resolve) => setTimeout(resolve, 5_000));
  expect(await askStates(zoeAgain)).toEqual([]);
  expect(isToldIn()).toBe(false);
  zoesFiles.writeFileSync = write;
  await zoeAgain.store.setName("Zoe B");
  await until(isToldIn, "her note once it is saved");
}, 60_000);

it("keeps an ask and its yes when the asker shows a note from before the Remove", async () => {
  const scene = await removedAgain();
  const { ada, mac, zoe, folderId, link, oldNote } = scene;
  async function show(phone: HelperPhone): Promise<void> {
    await meeting(mac, phone);
    for (const conn of connectionsWith(phone, identityOf(mac))) {
      phone.network.sendAnswer(conn, { kind: "membershipNote", note: oldNote });
    }
    await settled();
  }
  await zoe.store.ask(link);
  await until(() => keptMarks(mac).length === 1, "the ask on the helper");
  await show(zoe);
  expect(keptMarks(mac)).toEqual([undefined]);
  const { yes } = await acceptThrough({ ada, mac, zoe, folderId, link });
  mac.cut.drives.add(await ada.drives.keyOf(`keyring/${folderId}`));
  await give(scene, yes);
  await until(() => keptMarks(mac)[0] === false, "the letter on the helper");
  await settled();
  await ada.stop();
  await show(await startAgain(zoe));
  expect(keptMarks(mac)).toEqual([false]);
}, 60_000);

it.each(["no note", "a note about somebody else"])(
  "holds a yes back that shows the asker %s instead of its own",
  async (what) => {
    const scene = await letIn();
    const { mac, yes } = scene;
    const { helperNote: _note, ...bare } = yes;
    if (yes.answer.answer !== "accepted") throw new Error("no yes");
    const { note } = yes.answer;
    await give(scene, what === "no note" ? bare : { ...bare, helperNote: note });
    await until(() => keptMarks(mac)[0] === false, "the letter");
    await settled();
    expect(keptMarks(mac)).toEqual([false]);
  },
  40_000,
);

it("tells the Admin the versions it has, also after somebody else came in", async () => {
  const { hub, ada, mac, folderId, shareKey, ...scene } = await letIn();
  await give({ ada, mac }, scene.yes);
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  const keyringKey = await ada.drives.keyOf(`keyring/${folderId}`);
  function versions() {
    const [listsVersion = 0, keyringVersion = 0] = [shareKey, keyringKey].map((key) => {
      return ada.deps.node.replicas.get(key)?.length;
    });
    return { listsVersion, keyringVersion };
  }
  function isTold(): boolean {
    const word = mac.sent.findLast(
      (message) => "kind" in message && message.kind === "askers" && message.askers.length > 0,
    );
    const now = JSON.stringify(versions()).slice(1, -1);
    return JSON.stringify(word).includes(now);
  }
  await until(isTold, "the versions now");
  const before = versions();
  const sam = await phoneOn(hub, "Sam");
  await joinAsMember(ada.store, folderId, sam.store, shareKey);
  const after = versions();
  expect(after.listsVersion).toBeGreaterThan(before.listsVersion);
  expect(after.keyringVersion).toBeGreaterThan(before.keyringVersion);
  await until(isTold, "the versions after Sam");
}, 40_000);

it("leaves the answer on the helper while the asker's disk is full", async () => {
  const scene = await letIn();
  const { ada, mac, yes } = scene;
  const { code } = yes.answer;
  await give(scene, { ...yes, answer: { code, answer: "declined", askedAt: yes.askedAt } });
  await until(() => keptMarks(mac)[0] === true, "the letter on the helper");
  await ada.stop();
  const deps = restarted(scene.zoe.deps);
  const write = deps.fs.writeFileSync.bind(deps.fs);
  deps.fs.writeFileSync = () => {
    throw new Error("ENOSPC");
  };
  const zoe = await startPhone(deps);
  await until(async () => (await askStates(zoe))[0] === "declined", "the No");
  await settled();
  expect(keptMarks(mac)).toEqual([true]);
  deps.fs.writeFileSync = write;
  await zoe.store.setName("Zoe B");
  await until(() => keptMarks(mac).length === 0, "the helper to forget");
}, 40_000);
