/** A leave writes its "out" note before the person comes off the lists, and keeps them listed while the note cannot be signed. */
import { expect, it } from "vite-plus/test";
import {
  changeSaved,
  doraInAdasAlbum,
  type Phone,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 20_000 };

/** Leaves the only album on the phone. */
async function leave(leaver: Phone): Promise<void> {
  const [album] = (await leaver.store.folders()).folders;
  expect((await leaver.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();
}

function noteOf(identity: string, phone: Phone): string | undefined {
  return savedAlbum(phone.deps).notes?.[identity]?.state;
}

it('a leaver whose "out" cannot be signed stays on the lists, with the "out" still owed', async () => {
  const { ada, dora, doraKey, doraId } = await doraInAdasAlbum();
  await turnOff(ada);
  const leaving = await turnOn(ada, { devices: true, isUnsigned: true });
  const [album] = (await dora.store.folders()).folders;
  expect((await dora.store.leaveAlbum(album?.id ?? ""))[0]).toBeNull();

  await expect.poll(() => savedAlbum(leaving.deps).outOwed, PATIENT).toEqual([doraId]);
  expect(savedAlbum(leaving.deps).holders?.[doraKey]).toBe(doraId);
  expect(noteOf(doraId, leaving)).toBe("in");
  await Promise.all([leaving.store.close(), dora.store.close()]);
}, 60_000);

it('a signed leave writes the "out" note and leaves no "out" owed', async () => {
  const { ada, dora, doraKey, doraId } = await doraInAdasAlbum();
  const adaAgain = await turnOn(ada, { devices: true });

  await leave(dora);

  await expect.poll(() => noteOf(doraId, adaAgain), PATIENT).toBe("out");
  await expect.poll(() => savedAlbum(adaAgain.deps).holders?.[doraKey], PATIENT).toBeUndefined();
  expect(savedAlbum(adaAgain.deps).outOwed).toBeUndefined();
  await Promise.all([adaAgain.store.close(), dora.store.close()]);
}, 60_000);
