/** A yes saved before an Admin blocked someone is not handed on after the unblock; a new ask gets in. */
import { expect, it, vi } from "vite-plus/test";
import {
  acceptAsk,
  askThroughNewLink,
  eveAccepted,
  expectInAlbum,
  turnOn,
} from "./fakes/limited-phone.ts";

interface SentAnswer {
  ok: boolean;
  message: unknown;
}

/** Eve asked, went away, Ada accepted her and then blocked her. Ada unblocks while Eve is still away. */
async function unblockedAfterAccept() {
  const { ada, eve, eveId, id } = await eveAccepted();
  const adaAgain = await turnOn(ada, { devices: true });
  adaAgain.deps.isBlocked = (identity) => identity === eveId;
  adaAgain.store.blocksChanged();
  // The blocks plugin calls this before it lifts the block.
  adaAgain.store.unblocked(eveId);
  adaAgain.deps.isBlocked = () => false;
  adaAgain.store.blocksChanged();
  return { adaAgain, eve, id };
}

it("after an unblock, a yes accepted before the block is not handed on", async () => {
  const { adaAgain, eve } = await unblockedAfterAccept();
  const sent: SentAnswer[] = [];
  const { network } = adaAgain.deps;
  const sendAnswer = network.sendAnswer.bind(network);
  network.sendAnswer = (...args: Parameters<typeof sendAnswer>) => {
    const ok = sendAnswer(...args);
    sent.push({ ok, message: args[1] });
    return ok;
  };
  const eveAgain = await turnOn(eve, { devices: true });
  await vi.waitFor(() => expect(sent.some((each) => each.ok)).toBe(true), { timeout: 10_000 });
  expect(JSON.stringify(sent.map((each) => each.message))).not.toContain('"answer":"accepted"');
  expect((await eveAgain.store.folders()).folders).toEqual([]);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 60_000);

it("after an unblock, a new ask from them can be accepted and gets in", async () => {
  const { adaAgain, eve, id } = await unblockedAfterAccept();
  const eveAgain = await turnOn(eve, { devices: true });
  await askThroughNewLink(eveAgain, { admin: adaAgain, albumId: id });
  await acceptAsk(adaAgain, { albumId: id });
  await expectInAlbum(eveAgain);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 60_000);
