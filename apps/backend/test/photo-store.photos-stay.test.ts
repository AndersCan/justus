/** The Admin says who may not take photos out of an album, and only that person's phone hears it. */
import { afterEach, expect, it } from "vite-plus/test";
import type { ChannelMessage } from "../src/membership/records.ts";
import { PhotoError } from "../src/photo-error.ts";
import { joinAsMember } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import {
  type HelperPhone,
  meeting,
  phoneOn,
  startAgain,
  stopAll,
  until,
} from "./fakes/helper-phones.ts";
import { connectionsWith, identityOf } from "./help-messages.ts";

afterEach(stopAll);

async function albumOn(phone: HelperPhone, options: { shareKey: string }) {
  const { folders } = await phone.store.folders();
  return folders.find(({ shareKey }) => shareKey === options.shareKey);
}

/** Ada's album with Ben and Cleo in it. */
async function world() {
  const hub = createFakeHub();
  const [ada, ben, cleo] = await Promise.all([
    phoneOn(hub, "Ada"),
    phoneOn(hub, "Ben"),
    phoneOn(hub, "Cleo"),
  ]);
  const [error, created] = await ada.store.createFolder("Trip");
  if (error) throw error;
  const { id: folderId, shareKey } = created.folder;
  for (const member of [ben, cleo]) {
    await joinAsMember(ada.store, folderId, member.store, shareKey);
    await meeting(ada, member);
  }
  return { hub, ada, ben, cleo, folderId, shareKey };
}

async function stays(phone: HelperPhone, options: { shareKey: string }) {
  return (await albumOn(phone, options))?.photosStay === true;
}

it("tells the person at once, and nobody else", async () => {
  const { ada, ben, cleo, folderId, shareKey } = await world();
  const identity = identityOf(ben);
  const change = { folderId, identity, allowed: false };
  const told: number[] = [];
  const { sendAnswer } = ada.network;
  ada.network.sendAnswer = (conn: number, message: ChannelMessage) => {
    const isNaming =
      "kind" in message && message.kind === "photosStay" && message.albums.length > 0;
    if (isNaming) told.push(conn);
    return sendAnswer(conn, message);
  };
  expect(await ada.store.setMayTakeOut(change)).toEqual([null, { ok: true }]);
  await until(() => stays(ben, { shareKey }), "Ben's phone");
  expect((await albumOn(ada, { shareKey }))?.staysFor).toEqual([identity]);
  const onCleos = await albumOn(cleo, { shareKey });
  expect([onCleos?.staysFor, onCleos?.photosStay]).toEqual([undefined, undefined]);
  expect(new Set(told)).toEqual(new Set(connectionsWith(ada, identity)));

  await ada.store.setMayTakeOut({ ...change, allowed: true });
  await until(async () => !(await stays(ben, { shareKey })), "Ben's phone, free again");
  expect((await albumOn(ada, { shareKey }))?.staysFor).toBeUndefined();
});

it("reaches a phone that was off, and both phones still know after a restart", async () => {
  const { ada, ben, folderId, shareKey } = await world();
  const identity = identityOf(ben);
  await ben.stop();
  await ada.store.setMayTakeOut({ folderId, identity, allowed: false });
  const adaAgain = await startAgain(ada);
  expect((await albumOn(adaAgain, { shareKey }))?.staysFor).toEqual([identity]);
  const benAgain = await startAgain(ben);
  await until(() => stays(benAgain, { shareKey }), "Ben's phone");
  await adaAgain.stop();
  expect(await stays(await startAgain(benAgain), { shareKey })).toBe(true);
});

it("takes the word of the album's own Admin only", async () => {
  const { ada, ben, cleo, folderId, shareKey } = await world();
  const change = { folderId, identity: identityOf(cleo), allowed: false };
  const bens = await albumOn(ben, { shareKey });
  const [refused] = await ben.store.setMayTakeOut({ ...change, folderId: bens?.id ?? "" });
  expect(refused?.code).toBe(PhotoError.NOT_CREATOR);

  // A changed app on Ben's phone says it all the same.
  const album = ben.drives.discoveryKeyOf(shareKey);
  const { connections } = ben.store.debugState() as { connections: { conn: number }[] };
  for (const { conn } of connections) {
    ben.network.sendAnswer(conn, { kind: "photosStay", albums: [album] });
  }
  await ada.store.setMayTakeOut({ ...change, identity: identityOf(ben) });
  await until(() => stays(ben, { shareKey }), "Ada's word on Ben's phone");
  expect(await stays(cleo, { shareKey })).toBe(false);
});

it("refuses somebody who is not in the album", async () => {
  const { hub, ada, folderId } = await world();
  const zoe = await phoneOn(hub, "Zoe");
  const change = { folderId, identity: identityOf(zoe), allowed: false };
  const [refused] = await ada.store.setMayTakeOut(change);
  expect(refused?.code).toBe(PhotoError.NOT_FOUND);
});
