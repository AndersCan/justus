/** A yes saved before the Admin blocked someone is not owed to them when they come back. */
import { expect, it, vi } from "vite-plus/test";
import { eveAccepted, expectInAlbum, turnOn } from "./fakes/limited-phone.ts";

interface SentAnswer {
  ok: boolean;
  message: unknown;
}

interface MeetOptions {
  /** Ada blocks Eve after accepting her, before Eve is back. */
  isBlocked: boolean;
}

/** Eve asked and went away, and Ada accepted her. Then Eve's phone comes back and meets Ada's. */
async function meetAfterAccept(options: MeetOptions) {
  const { ada, eve, eveId } = await eveAccepted();
  const adaAgain = await turnOn(ada, { devices: true });
  const sent: SentAnswer[] = [];
  const { network } = adaAgain.deps;
  const sendAnswer = network.sendAnswer.bind(network);
  network.sendAnswer = (...args: Parameters<typeof sendAnswer>) => {
    const ok = sendAnswer(...args);
    sent.push({ ok, message: args[1] });
    return ok;
  };
  if (options.isBlocked) {
    adaAgain.deps.isBlocked = (identity) => identity === eveId;
    adaAgain.store.blocksChanged();
  }
  const eveAgain = await turnOn(eve, { devices: true });
  // The phones met: Ada's phone sent to Eve's, so its answers went out.
  await vi.waitFor(() => expect(sent.some((each) => each.ok)).toBe(true), { timeout: 10_000 });
  return { adaAgain, eveAgain, sentText: JSON.stringify(sent.map((each) => each.message)) };
}

it("a blocked person who asked is owed no yes for an accept saved before the block", async () => {
  const { adaAgain, eveAgain, sentText } = await meetAfterAccept({ isBlocked: true });
  expect(sentText).not.toContain('"answer":"accepted"');
  expect((await eveAgain.store.folders()).folders).toEqual([]);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 60_000);

it("control: the same meeting without a block gets the yes and puts them in the album", async () => {
  const { adaAgain, eveAgain, sentText } = await meetAfterAccept({ isBlocked: false });
  expect(sentText).toContain('"answer":"accepted"');
  await expectInAlbum(eveAgain);
  await Promise.all([adaAgain.store.close(), eveAgain.store.close()]);
}, 60_000);
