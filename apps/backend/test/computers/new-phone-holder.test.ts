/** On the Admin's phone it stays known whose the drives of somebody with a new phone are, also those of the lost one. */
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../../src/photo-store.ts";
import { DRIVE_PATH_MEMBERS } from "../../src/membership/join.ts";
import {
  addPhoto,
  albumOnMac,
  albumsOn,
  answerQuestion,
  bringBack,
  type Device,
  photosOn,
  start,
  stop,
  WAIT,
} from "../fakes/fake-devices.ts";
import { fakeStoreDeps, joinAsMember, restarted } from "../fakes/fake-store-deps.ts";
import { changeSaved, fileOn, savedAlbum } from "../fakes/limited-phone.ts";

const PHOTOS = ["ada.jpg", "dora.jpg", "new.jpg", "old.jpg"];

/** Dora is in the album too. Ben's lost phone and his new one both have a drive in it. */
async function benHasANewPhone() {
  const scene = await albumOnMac();
  const { hub, ada, ben, mac, id, shareKey } = scene;
  const dora = await start(fakeStoreDeps({ hub, deviceName: "Dora" }));
  const doraKey = await joinAsMember(ada.store, id, dora.store, shareKey);
  await addPhoto(ada, { name: "ada.jpg" });
  await addPhoto(ben, { name: "old.jpg" });
  await addPhoto(dora, { name: "dora.jpg" });
  await expect.poll(() => photosOn(mac), WAIT).toEqual(["ada.jpg", "dora.jpg", "old.jpg"]);
  const [lostKey = ""] = Object.keys(membersOn(ada, { shareKey })).filter((key) => key !== doraKey);
  const fresh = await start(fakeStoreDeps({ hub, deviceName: "Ben 2" }));
  await bringBack(fresh, { computer: mac });
  await answerQuestion(ben, { isMine: true });
  await expect.poll(async () => (await albumsOn(fresh))[0]?.role, WAIT).toBe("member");
  await addPhoto(fresh, { name: "new.jpg" });
  await expect.poll(() => photosOn(ada), WAIT).toEqual(PHOTOS);
  const { driveKey: freshKey = "" } = savedAlbum(fresh.deps) as { driveKey?: string };
  return { ...scene, dora, doraKey, lostKey, fresh, freshKey };
}

type Member = { name: string; addedAt: number; color: number };

function membersOn({ deps, store }: Device, options: { shareKey: string }): Record<string, Member> {
  const phone = { hub: deps.hub, node: deps.node, deps, store };
  return JSON.parse(fileOn(phone, { drive: options.shareKey, path: DRIVE_PATH_MEMBERS })).members;
}

function identityOf({ store }: Device): string {
  return store.identity() ?? "";
}

/** The Admin's phone starts again, and no drive says whose it is. */
async function startWithoutNames(admin: Device): Promise<Device> {
  const deps = restarted(admin.deps);
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const opened = await open(...args);
    const [, drive] = opened;
    if (!drive) return opened;
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = (...asked: Parameters<typeof readSmall>) =>
      asked[0] === "/device.json" ? Promise.resolve(undefined) : readSmall(...asked);
    const wholeHere = drive.wholeHere.bind(drive);
    drive.wholeHere = (...asked: Parameters<typeof wholeHere>) =>
      asked[0] === "/device.json" ? Promise.resolve("notHere") : wholeHere(...asked);
    return opened;
  };
  const store = createPhotoStore(deps);
  await store.ready();
  return { deps, store };
}

it("the drive of a new phone is listed as the lost one's was: same name, colour and first day", async () => {
  const { ada, lostKey, freshKey, shareKey } = await benHasANewPhone();
  const members = membersOn(ada, { shareKey });
  expect(members[freshKey]).toEqual({ ...members[lostKey], key: freshKey });
}, 60_000);

it("both drives stay on the lists when somebody whose drive nothing names goes off them", async () => {
  const scene = await benHasANewPhone();
  const { ada, ben, fresh, dora, doraKey, lostKey, freshKey, shareKey } = scene;
  for (const each of [ada, ben, fresh, dora]) await stop(each);
  changeSaved(ada.deps, ({ areHoldersKnown: _known, holders = {}, ...album }) => {
    const { [doraKey]: _dora, ...others } = holders;
    return { ...album, holders: others };
  });
  const adaAgain = await startWithoutNames(ada);
  await expect.poll(() => savedAlbum(adaAgain.deps).areHoldersKnown, WAIT).toBe(true);
  const listed = Object.keys(membersOn(adaAgain, { shareKey }));
  expect(listed.toSorted()).toEqual([lostKey, freshKey].toSorted());
  const { holders, notes, outOwed } = savedAlbum(adaAgain.deps);
  expect(holders).toEqual({ [lostKey]: identityOf(ben), [freshKey]: identityOf(fresh) });
  expect(notes?.[identityOf(ben)]?.state).toBe("in");
  await expect
    .poll(() => savedAlbum(adaAgain.deps).notes?.[identityOf(dora)]?.state, WAIT)
    .toBe("out");
  expect(outOwed ?? []).not.toContain(identityOf(ben));

  const freshAgain = await start(restarted(fresh.deps));
  await addPhoto(adaAgain, { name: "later.jpg" });
  await expect.poll(() => photosOn(freshAgain), WAIT).toEqual([...PHOTOS, "later.jpg"].toSorted());
  expect((await albumsOn(freshAgain))[0]?.notice).toBeUndefined();
  await adaAgain.store.close();
}, 90_000);
