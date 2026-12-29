/** On the Admin's phone: who was removed by an earlier version that did not know who they were is out after the update. */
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

/** Dora, who added `dora.jpg`, and Cy are in Ada's album as v0.6.0 left it, with the yes to each saved. All phones are off. */
async function albumFromBefore() {
  const { hub, ada, dora, id, shareKey, doraKey, doraId } = await doraWithAPhoto();
  const cy = phone(hub, "Cy");
  await cy.store.ready();
  const cyKey = await joinAsMember(ada.store, id, cy.store, shareKey);
  await expect.poll(() => photosOn(cy), PATIENT).toEqual(["dora.jpg"]);
  await Promise.all([ada, dora, cy].map(turnOff));
  for (const each of [ada, dora, cy]) changeSaved(each.deps, fromOldVersion);
  changeSaved(ada.deps, ({ answers, ...album }) => ({
    ...album,
    answers: { ...answers, [doraId]: "accepted" },
  }));
  return { ada, dora, cy, shareKey, doraKey, doraId, cyKey };
}

interface TakenOffOptions {
  shareKey: string;
  key: string;
}

function membersOn(admin: Phone, options: { shareKey: string }): Record<string, unknown> {
  const text = fileOn(admin, { drive: options.shareKey, path: DRIVE_PATH_MEMBERS });
  return JSON.parse(text).members;
}

/** As an earlier version wrote it: the drive is off the list of members. */
function takeOffList(admin: Phone, { shareKey, key }: TakenOffOptions) {
  const files = admin.node.replicas.get(shareKey)?.files;
  const file = files?.get(DRIVE_PATH_MEMBERS);
  if (!files || !file) throw new Error("the album has no list of members");
  const { [key]: _gone, ...members } = membersOn(admin, { shareKey });
  const write = (path: string, content: object) =>
    files.set(path, { ...file, bytes: Buffer.from(JSON.stringify(content)) });
  write(DRIVE_PATH_MEMBERS, { version: 1, members });
  return { write };
}

type World = Awaited<ReturnType<typeof albumFromBefore>>;

/** After the update Dora is out on every phone, and Cy stays. */
async function expectDoraOut({ ada, dora, cy, shareKey, doraId, cyKey }: World): Promise<void> {
  const [adaOn, doraOn, cyOn] = [
    await turnOn(ada, { devices: true }),
    await turnOn(dora, { devices: true }),
    await turnOn(cy, { devices: true }),
  ];
  const noteOnCy = () => savedAlbum(cyOn.deps).notes?.[doraId]?.state;
  await expect.poll(noteOnCy, PATIENT).toBe("out");
  await expect.poll(() => Object.keys(membersOn(adaOn, { shareKey })), PATIENT).toEqual([cyKey]);
  expect(savedAlbum(adaOn.deps).answers?.[doraId]).not.toBe("accepted");
  await expectRemoved(doraOn);
  await expectInAlbum(cyOn);
  await expect.poll(() => savedAlbum(adaOn.deps).moveOwed, PATIENT).toBeUndefined();
  await Promise.all([adaOn, doraOn, cyOn].map(({ store }) => store.close()));
}

it("a Remove that v1.4.0 saved by drive key only, and that was cut short, is still made", async () => {
  const world = await albumFromBefore();
  const { ada, doraKey } = world;
  changeSaved(ada.deps, (album) => ({
    ...album,
    moveOwed: [doraKey],
    unknownRemovals: { [doraKey]: { name: "Dora", at: Date.now() } },
  }));
  await expectDoraOut(world);
}, 60_000);

it("a mark that an earlier version left on somebody who is in the album puts nobody out", async () => {
  const { ada, shareKey, doraKey, cyKey } = await albumFromBefore();
  changeSaved(ada.deps, (album) => ({ ...album, moveOwed: [doraKey] }));
  const adaOn = await turnOn(ada, { devices: true });
  await expect.poll(() => savedAlbum(adaOn.deps).areHoldersKnown, PATIENT).toBe(true);
  await expect.poll(() => savedAlbum(adaOn.deps).moveOwed, PATIENT).toBeUndefined();
  const both = [doraKey, cyKey].toSorted();
  expect(Object.keys(membersOn(adaOn, { shareKey })).toSorted()).toEqual(both);
  expect(savedAlbum(adaOn.deps).outOwed).toBeUndefined();
  await adaOn.store.close();
}, 60_000);

it("somebody v0.6.0 took off the lists without knowing who, with their yes still saved, is out", async () => {
  const world = await albumFromBefore();
  takeOffList(world.ada, { shareKey: world.shareKey, key: world.doraKey });
  await expectDoraOut(world);
}, 60_000);

it.each([{ isOwed: false }, { isOwed: true }])(
  "somebody v0.6.0 removed without knowing who is out, its new key still owed: $isOwed",
  async ({ isOwed }) => {
    const world = await albumFromBefore();
    const { ada, shareKey, doraKey } = world;
    const { write } = takeOffList(ada, { shareKey, key: doraKey });
    write("/removed-people.json", { version: 1, keys: [doraKey] });
    if (isOwed) changeSaved(ada.deps, (album) => ({ ...album, moveOwed: [doraKey] }));
    await expectDoraOut(world);
  },
  60_000,
);
