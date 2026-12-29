/**
 * An album from v0.6.0 on the Admin's phone, before it is done looking whose each listed drive is: whoever holds the
 * one that nothing names gets nothing at any moment, also when they leave or are removed by it.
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

/** Dora, who added `dora.jpg`, and Cy are in Ada's album as v0.6.0 left it. All phones are off. */
async function albumFromBefore() {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraWithAPhoto();
  const cy = phone(hub, "Cy");
  await cy.store.ready();
  const cyKey = await joinAsMember(ada.store, id, cy.store, shareKey);
  await expect.poll(() => photosOn(cy), PATIENT).toEqual(["dora.jpg"]);
  await Promise.all([ada, dora, cy].map(turnOff));
  for (const each of [ada, dora, cy]) changeSaved(each.deps, fromOldVersion);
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

/** Looks all the time whether the phone gives them the album. `stop` tells how often it did. */
function watchServing(server: Phone, options: ServedOptions) {
  let served = 0;
  let isOn = true;
  function look(): void {
    if (!isOn) return;
    if (isServed(server, options)) served += 1;
    setImmediate(look);
  }
  look();
  return {
    stop() {
      isOn = false;
      return served;
    },
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function membersOn(admin: Phone, options: { shareKey: string }): string[] {
  const text = fileOn(admin, { drive: options.shareKey, path: DRIVE_PATH_MEMBERS });
  return Object.keys(JSON.parse(text).members);
}

const BROKEN = ["/members.json", "/removed-people.json", "/earlier.json", "/device.json"];
const WAYS = ["stays", "leaves", "is removed"] as const;

it.each(BROKEN.flatMap((path) => WAYS.map((how) => ({ path, how }))))(
  "somebody whose drive nothing names, and who $how, is not served while $path cannot be read, and is out once it can",
  async ({ path, how }) => {
    const { ada, dora, cy, id, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
    const watching = watchServing(ada, { shareKey, identity: doraId });
    const unnamed = new Set([doraKey]);
    const adaAgain = await turnOn(ada, { devices: true, unnamed, broken: new Set([path]) });
    const [doraOn, cyOn] = [
      await turnOn(dora, { devices: true }),
      await turnOn(cy, { devices: true }),
    ];
    if (how === "leaves") {
      const [album] = (await doraOn.store.folders()).folders;
      expect((await doraOn.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
    }
    // It could not say who is out.
    if (how === "is removed") {
      expect((await adaAgain.store.removeMember(id, doraKey))[0]?.message).toContain(
        "Cannot remove",
      );
    }
    await wait(LOOK_MS);
    expect(savedAlbum(adaAgain.deps).areHoldersKnown).toBeUndefined();
    // A read that fails clears nobody.
    expect(membersOn(adaAgain, { shareKey }).toSorted()).toEqual([doraKey, cyKey].toSorted());
    // Without a list, or a name, it knows of nobody that they are in.
    if (path !== "/device.json" && path !== DRIVE_PATH_MEMBERS) {
      await expect.poll(() => isServed(adaAgain, { shareKey, identity: cyId }), PATIENT).toBe(true);
    }
    await turnOff(adaAgain);
    const adaLast = await turnOn(adaAgain, { devices: true, unnamed });
    const noteOnCy = () => savedAlbum(cyOn.deps).notes?.[doraId]?.state;
    await expect.poll(noteOnCy, PATIENT).toBe("out");
    expect(membersOn(adaLast, { shareKey })).toEqual([cyKey]);
    expect(isServed(cyOn, { shareKey, identity: doraId })).toBe(false);
    if (how !== "leaves") await expectRemoved(doraOn);
    await expectInAlbum(cyOn);
    expect(watching.stop()).toBe(0);
    await Promise.all([adaLast, doraOn, cyOn].map(({ store }) => store.close()));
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
  "somebody whose drive nothing names is not served when the app is killed after write $writes of its first start, nor after the next",
  async ({ writes }) => {
    const { ada, dora, cy, shareKey, doraKey, doraId, cyKey, cyId } = await albumFromBefore();
    const watching = watchServing(ada, { shareKey, identity: doraId });
    expect(await startKilled(ada, { doraKey, writes })).toBe(true);
    const adaLast = await turnOn(ada, { devices: true, unnamed: new Set([doraKey]) });
    const others = [await turnOn(dora, { devices: true }), await turnOn(cy, { devices: true })];
    await expectRemoved(others[0]!);
    await expectInAlbum(others[1]!);
    expect(membersOn(adaLast, { shareKey })).toEqual([cyKey]);
    expect(isServed(adaLast, { shareKey, identity: cyId })).toBe(true);
    for (const each of [adaLast, ...others]) expect(await photosOn(each)).toEqual(["dora.jpg"]);
    expect(watching.stop()).toBe(0);
    await Promise.all([adaLast, ...others].map(({ store }) => store.close()));
  },
  90_000,
);
