/** Ben helps the Admin and loses his phone; a new one takes its place, on fake devices. */
import { join } from "node:path";
import { afterEach, expect, it } from "vite-plus/test";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import { type FakeStoreDeps, fakeStoreDeps } from "../fakes/fake-store-deps.ts";
import { createFakeHub, setFakeNodeConnected } from "../fakes/fake-world.ts";
import {
  addComputer,
  addPhoto,
  albumOf,
  answer,
  bring,
  closeDevices,
  type Device,
  expectPhotos,
  hasNoHelper,
  identityOf,
  letIn,
  ownAlbumDrive,
  peopleOn,
  phonesHeardOf,
  photosOn,
  savedAlbum,
  settle,
  start,
  startAgain,
  startNextDay,
  stop,
  WAIT,
} from "../fakes/lost-phone.ts";

afterEach(closeDevices);

interface TextOptions {
  name: "helper.json" | "helping.json" | "justus.json";
}

function textOf(device: Device, options: TextOptions): string {
  const { deps } = device;
  const { name } = options;
  const path = join(deps.storageDir, name);
  return deps.fs.existsSync(path) ? String(deps.fs.readFileSync(path, "utf8")) : "";
}

function codeOf(admin: Device): string {
  const { folders }: { folders: { invite?: { code?: string } }[] } = JSON.parse(
    textOf(admin, { name: "justus.json" }),
  );
  const code = folders[0]?.invite?.code;
  if (code === undefined) throw new Error("the album has no invite link");
  return code;
}

/** Ada is the Admin; Ben helps her, and has a new phone, `fresh`, in place of the one that is off now. */
async function helperReplaced() {
  const hub = createFakeHub();
  let ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const mac = await start(fakeStoreDeps({ hub, deviceName: "Mac", isComputer: true }));
  const [failed] = await ada.store.createFolder("Shared");
  if (failed) throw failed;
  const ben = await letIn(ada, { hub, name: "Ben" });
  await addPhoto(ada, "ada.jpg");
  await addComputer(ben, { computer: mac });
  await expectPhotos([ben], ["ada.jpg"]);
  function photosOnMac(): Promise<string[]> {
    // The fakes do not look again at who gets what when a connection opens anew.
    setFakeNodeConnected({ hub, node: mac.deps.node, connected: true });
    return photosOn(mac);
  }
  await expect.poll(photosOnMac, WAIT).toEqual(["ada.jpg"]);
  const lost = identityOf(ben);
  await ada.store.setHelper({ identity: lost });
  await expect.poll(() => textOf(ben, { name: "helping.json" }), WAIT).toContain(codeOf(ada));
  await stop(ben);

  const early = await start(fakeStoreDeps({ hub, deviceName: "Fresh" }));
  await bring(early, { computer: mac });
  await expect.poll(() => savedAlbum(early)?.shareKey, WAIT).toBe(albumOf(ada).shareKey);
  await expect.poll(() => phonesHeardOf(ada).length, WAIT).toBe(1);
  const fresh = await startNextDay(early);
  await startNextDay(mac);
  ada = await startNextDay(ada);
  return { ada, ben, fresh, lost };
}

it("ends the help of a phone that was replaced, on both sides", async () => {
  const replaced = await helperReplaced();
  const { ben, fresh, lost } = replaced;
  let { ada } = replaced;
  function helperOf(): unknown {
    return JSON.parse(textOf(ada, { name: "helper.json" }) || "{}").helper;
  }
  await expect.poll(helperOf, WAIT).not.toBe(lost);
  expect(await hasNoHelper(ada)).toBe(true);
  ada = await startAgain(ada);
  expect(await hasNoHelper(ada)).toBe(true);

  const before = codeOf(ada);
  await ada.store.turnOffInvite(albumOf(ada).id);
  expect(codeOf(ada)).not.toBe(before);
  const found = await startAgain(ben);
  await settle();
  await settle();
  expect(textOf(found, { name: "helping.json" })).not.toContain(codeOf(ada));
  // It knows itself that it helps nobody any more.
  await expect.poll(() => textOf(found, { name: "helping.json" }), WAIT).not.toContain(before);
  // The Admin can pick the new phone.
  await ada.store.setHelper({ identity: identityOf(fresh) });
  await expect.poll(() => textOf(fresh, { name: "helping.json" }), WAIT).toContain(codeOf(ada));
  expect(await hasNoHelper(ada)).toBe(false);
}, 120_000);

it("tells the Admin when the old phone says no to the new one that helps", async () => {
  const { ada, ben, fresh } = await helperReplaced();
  async function pick(): Promise<Error | null> {
    return (await ada.store.setHelper({ identity: identityOf(fresh) }))[0];
  }
  await expect.poll(pick, WAIT).toBeNull();
  await expect.poll(() => textOf(fresh, { name: "helping.json" }), WAIT).toContain(codeOf(ada));
  expect(await hasNoHelper(ada)).toBe(false);
  const found = await startAgain(ben);
  await answer(found, { isMine: false });
  await expect.poll(() => hasNoHelper(ada), WAIT).toBe(true);
}, 120_000);

async function membersOf(admin: Device): Promise<string[]> {
  const drive = await ownAlbumDrive(admin);
  const { members } = JSON.parse((await drive.readSmall("/members.json", 100_000)) ?? "{}");
  return Object.keys(members);
}

it("shows a person's old role until each of their drives has the new one", async () => {
  const { ada: before, ben } = await helperReplaced();
  await expect.poll(() => membersOf(before), WAIT).toHaveLength(2);
  const members = await membersOf(before);
  // The new phone's: the person is shown once, by that one.
  const shown = members.find((key) => key !== albumOf(ben).driveKey) ?? "";
  let writesLeft = 1;
  const failing = "/viewers.json";
  // Opening gives the same drive again: each is wrapped once.
  const limited = new Set<unknown>();
  function failSecond(deps: FakeStoreDeps): void {
    const openDrive = deps.drives.open.bind(deps.drives);
    deps.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
      const opened = await openDrive(...args);
      const [, drive] = opened;
      if (drive === null || limited.has(drive)) return opened;
      limited.add(drive);
      const put = drive.put.bind(drive);
      drive.put = async (...asked: Parameters<Drive["put"]>) => {
        if (asked[0] !== failing) return put(...asked);
        writesLeft -= 1;
        if (writesLeft < 0) throw new Error("no room for the list");
        return put(...asked);
      };
      return opened;
    };
  }
  const ada = await startAgain(before, { limit: failSecond });
  // Whose drives they are has to be read again first.
  await expect.poll(() => peopleOn(ada), WAIT).toHaveLength(2);
  const { id } = albumOf(ada);
  const [failed] = await ada.store.makeViewer(id, shown);
  expect(failed).not.toBeNull();
  expect(await membersOf(ada)).toEqual([shown]);
  writesLeft = 2;
  expect((await ada.store.makeViewer(id, shown))[0]).toBeNull();
  expect(await membersOf(ada)).toEqual([]);

  // The lost phone is on both lists then: the phone in use is still a Viewer, and the next try goes on.
  writesLeft = 0;
  expect((await ada.store.makeMember(id, shown))[0]).not.toBeNull();
  expect(await membersOf(ada)).not.toContain(shown);
  writesLeft = Infinity;
  expect((await ada.store.makeMember(id, shown))[0]).toBeNull();
  expect(await membersOf(ada)).toHaveLength(2);
}, 120_000);
