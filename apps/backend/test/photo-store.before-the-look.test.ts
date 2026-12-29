/**
 * An album on the Admin's phone before it is done looking whose each listed drive is. Whoever is on the lists gets
 * everything. Whoever left or was removed by a drive that nothing names, as in an album from v0.6.0, gets nothing.
 */
import { expect, it } from "vite-plus/test";
import { DRIVE_PATH_MEMBERS } from "../src/membership/join.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import {
  changeSaved,
  doraWithAPhoto,
  expectInAlbum,
  expectRemoved,
  fileOn,
  fromOldVersion,
  phone,
  type Phone,
  photosOn,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 20_000 };
/** Longer than the look takes when nothing is in its way. */
const LOOK_MS = 2_000;

interface BeforeOptions {
  /** As v1.4.0 left it, which had saved everything but that the Admin's phone looked. */
  isNewer?: boolean;
}

/** Dora, who added `dora.jpg`, and Cy are in Ada's album as v0.6.0 left it. All phones are off. */
async function albumFromBefore({ isNewer = false }: BeforeOptions = {}) {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraWithAPhoto();
  const cy = phone(hub, "Cy");
  await cy.store.ready();
  const cyKey = await joinAsMember(ada.store, id, cy.store, shareKey);
  await expect.poll(() => photosOn(cy), PATIENT).toEqual(["dora.jpg"]);
  await Promise.all([ada, dora, cy].map(turnOff));
  if (isNewer) changeSaved(ada.deps, (album) => ({ ...album, areHoldersKnown: undefined }));
  else for (const each of [ada, dora, cy]) changeSaved(each.deps, fromOldVersion);
  // What the app answered before it stopped.
  ada.node.mayServe = undefined;
  const cyId = cy.store.identity() ?? "";
  return { ada, dora, cy, id, shareKey, doraKey, doraId, cyKey, cyId };
}

interface ServedOptions {
  shareKey: string;
  identity: string;
}

function isServed({ deps, node }: Phone, options: ServedOptions): boolean {
  const { identity, shareKey } = options;
  const discoveryKey = deps.drives.discoveryKeyOf(shareKey);
  return node.mayServe?.({ identity, discoveryKey }) ?? false;
}

/** Looks all the time whether the phone gives them the album. `stop` tells how often it did, and how often not. */
function watchServing(server: Phone, options: ServedOptions) {
  const seen = { served: 0, refused: 0 };
  let isOn = true;
  function look(): void {
    if (!isOn) return;
    // A phone that is off, or starts, gives nobody anything.
    if (server.node.mayServe) seen[isServed(server, options) ? "served" : "refused"] += 1;
    setImmediate(look);
  }
  look();
  return {
    stop() {
      isOn = false;
      return seen;
    },
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** As v0.6.0 wrote it: the drive is off the list of members. */
function takeOffList(admin: Phone, options: { shareKey: string; key: string }): void {
  const files = admin.node.replicas.get(options.shareKey)?.files;
  const file = files?.get(DRIVE_PATH_MEMBERS);
  if (!files || !file) throw new Error("the album has no list of members");
  const { [options.key]: _gone, ...members } = JSON.parse(String(Buffer.from(file.bytes))).members;
  const text = JSON.stringify({ version: 1, members });
  files.set(DRIVE_PATH_MEMBERS, { ...file, bytes: Buffer.from(text) });
}

function membersOn(admin: Phone, options: { shareKey: string }): string[] {
  const text = fileOn(admin, { drive: options.shareKey, path: DRIVE_PATH_MEMBERS });
  return Object.keys(JSON.parse(text).members);
}

const BROKEN = ["/members.json", "/removed-people.json", "/earlier.json", "/device.json"];
const WAYS = ["stays", "leaves", "is removed"] as const;

it.each(BROKEN.flatMap((path) => WAYS.map((how) => ({ path, how }))))(
  "somebody whose drive nothing names $how while $path cannot be read, and is served no more after that, but by nothing else",
  async ({ path, how }) => {
    const { ada, dora, cy, id, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
    const [toDora, toCy] = [
      { shareKey, identity: doraId },
      { shareKey, identity: cyId },
    ];
    const unnamed = new Set([doraKey]);
    const adaAgain = await turnOn(ada, { devices: true, unnamed, broken: new Set([path]) });
    const [doraOn, cyOn] = [
      await turnOn(dora, { devices: true }),
      await turnOn(cy, { devices: true }),
    ];
    const areListsHere = path !== DRIVE_PATH_MEMBERS;
    if (areListsHere) {
      for (const to of [toDora, toCy]) {
        await expect.poll(() => isServed(adaAgain, to), PATIENT).toBe(true);
      }
    }
    if (how === "leaves") {
      const [album] = (await doraOn.store.folders()).folders;
      expect((await doraOn.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
    }
    let isStaying = how === "stays";
    if (how === "is removed") {
      const [error] = await adaAgain.store.removeMember(id, doraKey);
      // Without the lists nothing is written, and the Admin is told so.
      isStaying = path === "/members.json" || path === "/removed-people.json";
      expect(error !== null).toBe(isStaying);
    }
    if (!isStaying) await expect.poll(() => isServed(adaAgain, toDora), PATIENT).toBe(false);
    const watching = watchServing(ada, toDora);
    await wait(LOOK_MS);
    expect(savedAlbum(adaAgain.deps).areHoldersKnown).toBeUndefined();
    // A read that fails clears nobody.
    expect(membersOn(adaAgain, { shareKey })).toContain(cyKey);
    if (isStaying) expect(membersOn(adaAgain, { shareKey })).toContain(doraKey);
    // Who is on the lists and did nothing is served. When neither can be named, nothing tells who of the two went.
    if (areListsHere && (isStaying || path !== "/device.json")) {
      expect(isServed(adaAgain, toCy)).toBe(true);
    }
    if (isStaying && areListsHere) expect(watching.stop().refused).toBe(0);
    await turnOff(adaAgain);
    const adaLast = await turnOn(adaAgain, { devices: true, unnamed });
    const noteOnCy = () => savedAlbum(cyOn.deps).notes?.[doraId]?.state;
    await expect.poll(noteOnCy, PATIENT).toBe("out");
    expect(membersOn(adaLast, { shareKey })).toEqual([cyKey]);
    expect(isServed(cyOn, toDora)).toBe(false);
    if (how !== "leaves") await expectRemoved(doraOn);
    await expectInAlbum(cyOn);
    if (!isStaying) expect(watching.stop().served).toBe(0);
    await Promise.all([adaLast, doraOn, cyOn].map(({ store }) => store.close()));
  },
  90_000,
);

// An accept saves whose drive it is since v1.1.0, so nobody there can be mistaken for somebody who went.
it.each(BROKEN)(
  "in an album from v1.4.0 everybody gets everything for as long as %s cannot be read, and only who is removed is out",
  async (path) => {
    const { ada, dora, cy, shareKey, doraKey, doraId, cyId, id } = await albumFromBefore({
      isNewer: true,
    });
    const broken = new Set([path]);
    const adaAgain = await turnOn(ada, { devices: true, broken });
    const [toDora, toCy] = [
      { shareKey, identity: doraId },
      { shareKey, identity: cyId },
    ];
    for (const to of [toDora, toCy]) {
      await expect.poll(() => isServed(adaAgain, to), PATIENT).toBe(true);
    }
    const [watchingDora, watchingCy] = [toDora, toCy].map((to) => watchServing(ada, to));
    const others = [await turnOn(dora, { devices: true }), await turnOn(cy, { devices: true })];
    expect((await adaAgain.store.addBytes("later.jpg", Buffer.from("later")))[0]).toBeNull();
    for (const each of others) {
      await expect.poll(() => photosOn(each), PATIENT).toEqual(["dora.jpg", "later.jpg"]);
    }
    await wait(LOOK_MS);
    // Nothing has to be read for a drive whose holder is saved.
    expect(savedAlbum(adaAgain.deps).areHoldersKnown).toBe(path === "/device.json" || undefined);
    expect(watchingDora?.stop()).toMatchObject({ refused: 0 });
    broken.clear();
    expect((await adaAgain.store.removeMember(id, doraKey))[0]).toBeNull();
    expect(isServed(adaAgain, toDora)).toBe(false);
    await expectRemoved(others[0]!);
    expect(watchingCy?.stop()).toMatchObject({ refused: 0 });
    await Promise.all([adaAgain, ...others].map(({ store }) => store.close()));
  },
  90_000,
);

interface KillOptions {
  doraKey: string;
  writes: number;
}

/** Starts the phone, and kills the app after so many writes. Resolves to whether it got that far. */
async function startKilled(admin: Phone, options: KillOptions): Promise<boolean> {
  let left = options.writes;
  function write(): void {
    if (left === 0) throw new Error("the app was killed");
    left -= 1;
  }
  const { fs } = admin.deps;
  const dying: typeof fs = Object.create(fs);
  dying.renameSync = (...asked: Parameters<typeof fs.renameSync>) => {
    write();
    fs.renameSync(...asked);
  };
  admin.node.beforeWrite = write;
  const reach = { devices: true, unnamed: new Set([options.doraKey]) };
  // Killed that early, the app does not even start.
  const [killed] = await Promise.allSettled([
    turnOn({ ...admin, deps: { ...admin.deps, fs: dying } }, reach),
    wait(LOOK_MS),
  ]);
  if (killed.status === "fulfilled") await turnOff(killed.value);
  admin.node.beforeWrite = undefined;
  return left === 0;
}

it.each(Array.from({ length: 14 }, (_, index) => ({ writes: index })))(
  "somebody v0.6.0 removed without knowing who is not served when the app is killed after write $writes of its first start, nor after the next",
  async ({ writes }) => {
    const { ada, dora, cy, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
    changeSaved(ada.deps, (album) => ({
      ...album,
      answers: { [doraId]: "accepted", [cyId]: "accepted" },
    }));
    takeOffList(ada, { shareKey, key: doraKey });
    const watching = watchServing(ada, { shareKey, identity: doraId });
    expect(await startKilled(ada, { doraKey, writes })).toBe(true);
    const adaLast = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
    const others = [await turnOn(dora, { devices: true }), await turnOn(cy, { devices: true })];
    await expectRemoved(others[0]!);
    await expectInAlbum(others[1]!);
    expect(membersOn(adaLast, { shareKey })).toEqual([cyKey]);
    expect(isServed(adaLast, { shareKey, identity: cyId })).toBe(true);
    expect(watching.stop().served).toBe(0);
    await Promise.all([adaLast, ...others].map(({ store }) => store.close()));
  },
  90_000,
);
