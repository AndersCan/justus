/** Somebody blocked gets nothing of the album in between: not while their yes ends, and not when the Admin's phone learns only later that this is their phone. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { writeNewPhone, writePhoneAnswer } from "../src/new-phone/new-phone-texts.ts";
import { writeDeviceList, writeMyPerson } from "../src/devices/device-texts.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import {
  block,
  changeSaved,
  eveAccepted,
  fromOldVersion,
  type Phone,
  phone,
  type Reach,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 10_000 };

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Whether the Admin's phone gives them the album now. */
function isServed(identity: string, admin: Phone): boolean | undefined {
  const discoveryKey = admin.deps.drives.discoveryKeyOf(savedAlbum(admin.deps).shareKey ?? "");
  return admin.node.mayServe?.({ identity, discoveryKey });
}

/** From now on no yes leaves this phone, so the ask of whoever was let in stays open. */
function keepYeses({ deps }: Phone): void {
  const send = deps.network.sendAnswer.bind(deps.network);
  deps.network.sendAnswer = (...args: Parameters<typeof send>) => {
    const isYes = (args[1] as { answer?: string }).answer === "accepted";
    return isYes ? Promise.resolve(false) : send(...args);
  };
}

it("a list read while their place is still on the lists does not give them the album again", async () => {
  const { ada, dora, doraKey, eve, eveId, id } = await eveAccepted();
  // Their "in" note was not signed yet.
  changeSaved(ada.deps, ({ notes, ...album }) => {
    const { [eveId]: _theirs, ...others } = notes ?? {};
    return { ...album, notes: others };
  });
  const answered = Promise.withResolvers<void>();
  const written = Promise.withResolvers<void>();
  const reach: Reach = { devices: true, isUnsigned: true, updateAfter: answered.promise };
  const admin = await turnOn(ada, reach);
  keepYeses(admin);
  const who = await turnOn(eve, { devices: true });
  await wait(1_000);
  block(admin, { identity: eveId });
  expect(isServed(eveId, admin)).toBe(false);
  // Another change of the lists takes long, and the end of the yes waits for it.
  reach.beforeWrite = async (path) => {
    if (path === "/viewers.json") await written.promise;
  };
  const changing = admin.store.makeViewer(id, doraKey);
  answered.resolve();
  await expect.poll(() => savedAlbum(admin.deps).answers?.[eveId], PATIENT).toBeUndefined();

  let isGiven = false;
  const watch = setInterval(() => (isGiven ||= isServed(eveId, admin) ?? false), 5);
  // Somebody else in the album connects: this phone looks at who is on the lists.
  const other = await turnOn(dora, { devices: true });
  await wait(1_500);
  written.resolve();
  expect((await changing)[0]).toBeNull();
  await expect.poll(() => savedAlbum(admin.deps).unsureYeses, PATIENT).toBeUndefined();
  await wait(1_000);
  clearInterval(watch);
  expect(isGiven).toBe(false);
  expect(savedAlbum(admin.deps).answers?.[eveId]).not.toBe("accepted");
  await Promise.all([admin, who, other].map(({ store }) => store.close()));
}, 60_000);

interface NewPhoneOptions {
  old: Phone;
  computer: Phone;
}

/** The phone tells everybody it is connected to that it took the place of the old one: a computer named it, and the old one said yes. */
async function sayWhoseItIs(newPhone: Phone, options: NewPhoneOptions): Promise<void> {
  const { old, computer } = options;
  const [phoneId = "", oldId = "", computerId = ""] = [newPhone, old, computer].map(({ store }) =>
    store.identity(),
  );
  function signerOf({ deps }: Phone) {
    return (text: Uint8Array) => deps.drives.signAsIdentity(text);
  }
  const computers = [{ identity: computerId, name: "Mac" }];
  const list = { v: 1, person: oldId, from: oldId, counter: 1, computers, shutOut: [] } as const;
  const word = { v: 1, person: oldId, from: computerId, counter: 1 } as const;
  const naming = { v: 1, old: oldId, phone: phoneId, computer: computerId, counter: 1 } as const;
  const yes = { v: 1, from: oldId, phone: phoneId, answer: "yes" } as const;
  const devices = {
    kind: "devices",
    person: oldId,
    lists: [signed(await writeDeviceList(signerOf(old), list))],
    words: [signed(await writeMyPerson(signerOf(computer), word))],
  } as const;
  const news = {
    kind: "newPhone",
    byComputer: signed(await writeNewPhone(signerOf(computer), naming)),
    byPhone: signed(await writeNewPhone(signerOf(newPhone), naming)),
    answers: [signed(await writePhoneAnswer(signerOf(old), yes))],
  } as const;
  const { network } = newPhone.deps;
  for (const message of [devices, news]) {
    const said = Array.from({ length: 50 }, (_, conn) => network.sendAnswer(conn, message));
    expect(said.filter(Boolean)).not.toEqual([]);
  }
}

function signed<Text>([failed, text]: [Error, null] | [null, Text]): Text {
  if (failed) throw failed;
  return text;
}

it("a yes is held back at once when this phone learns that it went to a new phone of somebody blocked", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const answered = Promise.withResolvers<void>();
  const admin = await turnOn(ada, { devices: true, updateAfter: answered.promise });
  const [ben, mac] = [phone(admin.hub, "Ben"), phone(admin.hub, "Mac")];
  await Promise.all([ben.store.ready(), mac.store.ready()]);
  // Ada knows Ben from another album.
  const [failed, created] = await admin.store.createFolder("Other");
  if (failed) throw failed;
  const { id, shareKey } = created.folder;
  await joinAsMember(admin.store, id, ben.store, shareKey);
  keepYeses(admin);
  const who = await turnOn(eve, { devices: true });
  block(admin, { identity: ben.store.identity() ?? "" });
  await wait(1_500);
  expect(isServed(eveId, admin)).toBe(true);
  await sayWhoseItIs(who, { old: ben, computer: mac });
  await expect.poll(() => isServed(eveId, admin), { timeout: 1_000 }).toBe(false);
  expect(savedAlbum(admin.deps).unsureYeses).toEqual([eveId]);
  // Their phone tells that the yes never came: it ends for good.
  answered.resolve();
  await expect.poll(() => savedAlbum(admin.deps).answers?.[eveId], PATIENT).not.toBe("accepted");
  expect(isServed(eveId, admin)).toBe(false);
  await Promise.all([admin, who, ben, mac].map(({ store }) => store.close()));
}, 60_000);

it("a yes that was ending when the app stopped gives nothing after the start", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const reach: Reach = { devices: true };
  const admin = await turnOn(ada, reach);
  keepYeses(admin);
  const { fs, storageDir } = admin.deps;
  const saved: string[] = [];
  let isEnding = false;
  const write = fs.writeFileSync.bind(fs);
  fs.writeFileSync = (...args: Parameters<typeof write>) => {
    write(...args);
    if (isEnding && String(args[0]).includes("justus.json")) saved.push(String(args[1]));
  };
  const who = await turnOn(eve, { devices: true });
  await wait(1_000);
  isEnding = true;
  // It stopped before their place was off the lists.
  reach.beforeWrite = async (path) => {
    if (path === "/viewers.json") throw new Error("the app stops");
  };
  block(admin, { identity: eveId });
  await expect.poll(() => savedAlbum(admin.deps).answers?.[eveId], PATIENT).not.toBe("accepted");
  await wait(500);
  isEnding = false;
  await Promise.all([turnOff(who), turnOff(admin)]);
  const states = [...new Set(saved)];
  expect(states.length).toBeGreaterThan(2);
  const file = join(storageDir, "justus.json");
  const after: boolean[] = [];
  for (const state of states) {
    write(file, state);
    admin.deps.isBlocked = (identity) => identity === eveId;
    const again = await turnOn(admin, { devices: true });
    await wait(700);
    after.push(isServed(eveId, again) ?? false);
    await turnOff(again);
  }
  expect(after).toEqual(states.map(() => false));
}, 90_000);

it("a yes of v0.6.0 for a drive that nothing names yet stays held back, and their phone cannot name it", async () => {
  const { ada, eve, eveId, eveKey, doraKey, doraId } = await eveAccepted();
  changeSaved(ada.deps, (album) => ({ ...fromOldVersion(album), holders: { [doraKey]: doraId } }));
  const admin = await turnOn(ada, { devices: true });
  keepYeses(admin);
  block(admin, { identity: eveId });
  const who = await turnOn(eve, { devices: true });
  await expect.poll(() => savedAlbum(admin.deps).answers?.[eveId], PATIENT).not.toBe("accepted");
  await wait(2_000);
  expect(savedAlbum(admin.deps).unsureYeses).toEqual([eveId]);
  const { drives } = admin.deps;
  const gets = (drive: string) =>
    admin.node.mayServe?.({ identity: eveId, discoveryKey: drives.discoveryKeyOf(drive) });
  expect([savedAlbum(admin.deps).shareKey ?? "", eveKey].map(gets)).toEqual([false, false]);
  await Promise.all([admin, who].map(({ store }) => store.close()));
}, 60_000);

it("an invite to the album is refused for somebody blocked, and no invite goes out to them", async () => {
  const { ada, eveId, id } = await eveAccepted();
  const admin = await turnOn(ada, { devices: true });
  block(admin, { identity: eveId });
  const [refused] = await admin.store.offerAlbum(id, eveId, "member");
  expect(refused?.code).toBe("justus.photos/request-cancelled");
  const [, after] = await admin.store.offerAlbum(id, eveId, "member");
  expect(after).toBeNull();
  await admin.store.close();
}, 30_000);
