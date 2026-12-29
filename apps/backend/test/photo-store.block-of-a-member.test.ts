/** A block puts nobody out who is in the album, also when this phone only has old copies of their drives or never told them the yes. */
import { expect, it } from "vite-plus/test";
import {
  block,
  eveAccepted,
  expectInAlbum,
  type Phone,
  savedAlbum,
  turnOff,
  turnOn,
  unblock,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 20_000 };
const REQUESTS = "/requests.json";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** What the album on this phone says of somebody. */
function standingOf(identity: string, admin: Phone) {
  const { answers, notes, unsureYeses } = savedAlbum(admin.deps);
  return { answer: answers?.[identity], state: notes?.[identity]?.state, unsureYeses };
}

const IN_IT = { answer: "accepted", state: "in", unsureYeses: undefined };

it("a member of whom this phone only has the old ask is not put out by a block while their phone is off", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const oldAsk = ada.node.replicas.get(eveId)?.files.get(REQUESTS);
  if (oldAsk === undefined) throw new Error("Ada's phone has no copy of the ask");
  const kept = { ...oldAsk };
  const first = await turnOn(ada, { devices: true });
  const who = await turnOn(eve, { devices: true });
  await expectInAlbum(who);
  await expect.poll(() => savedAlbum(first.deps).notes?.[eveId]?.state, PATIENT).toBe("in");
  await wait(1_500);
  await Promise.all([turnOff(who), turnOff(first)]);
  first.node.replicas.get(eveId)?.files.set(REQUESTS, kept);
  // What her drive in the album says never reached Ada's phone.
  const admin = await turnOn(first, { devices: true, unread: new Set(["/holding.json"]) });
  block(admin, { identity: eveId });
  await expect
    .poll(() => standingOf(eveId, admin), PATIENT)
    .toEqual({ ...IN_IT, unsureYeses: [eveId] });
  await unblock(admin, { identity: eveId });
  const back = await turnOn(who, { devices: true });
  await expect.poll(() => standingOf(eveId, admin), PATIENT).toEqual(IN_IT);
  await expectInAlbum(back);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 90_000);
