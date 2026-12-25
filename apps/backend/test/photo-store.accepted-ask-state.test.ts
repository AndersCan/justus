/** What a phone says about a request that was accepted while its album is not here yet. */
import { expect, it, vi } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { DriveStore } from "../src/ports/drive-store.ts";
import { type FakeStoreDeps, restarted } from "./fakes/fake-store-deps.ts";
import { setFakeNodeConnected } from "./fakes/fake-world.ts";
import { eveAccepted, expectInAlbum, type Phone, turnOff, turnOn } from "./fakes/limited-phone.ts";

interface FailingPhone extends Phone {
  /** Codes of the pushes about a request. */
  pushes: string[];
}

interface FailOptions {
  error: Error;
}

/** Hyperdrive's error for a drive that was written with another key. */
function otherKeyError(): Error {
  return Object.assign(new Error("DECODING_ERROR: Decoding error"), { code: "DECODING_ERROR" });
}

/** Turns a phone on whose own drive for a request does not open. */
async function turnOnFailing(asker: Phone, options: FailOptions): Promise<FailingPhone> {
  const { hub, node } = asker;
  setFakeNodeConnected({ hub, node, connected: true });
  const deps: FakeStoreDeps = restarted(asker.deps);
  const openOwn = deps.drives.openOwn.bind(deps.drives);
  deps.drives.openOwn = async (...args: Parameters<DriveStore["openOwn"]>) => {
    if (args[0]?.startsWith("ask/")) throw options.error;
    return openOwn(...args);
  };
  const pushes: string[] = [];
  const onChanged = deps.onChanged;
  deps.onChanged = (change) => {
    if (change.cause === "ask" && change.code) pushes.push(change.code);
    onChanged(change);
  };
  const store = createPhotoStore(deps);
  await store.ready();
  return { hub, node, deps, store, pushes };
}

async function askStates({ store }: Phone) {
  return (await store.folders()).asks.map(({ status, accepted }) => ({ status, accepted }));
}

it("a request nobody answered yet says nothing about an accept", async () => {
  const { eve } = await eveAccepted();
  const eveAlone = await turnOn(eve, { devices: true });
  expect(await askStates(eveAlone)).toEqual([{ status: "waiting", accepted: undefined }]);
  await eveAlone.store.close();
}, 40_000);

it("a request whose own drive holds another key cannot be opened, says so once, and again after a restart", async () => {
  const { ada, eve } = await eveAccepted();
  const adaAgain = await turnOn(ada, { devices: true });
  const cannotOpen = [{ status: "waiting", accepted: "cannotOpen" }];
  const eveAgain = await turnOnFailing(eve, { error: otherKeyError() });
  await expect.poll(() => askStates(eveAgain), { timeout: 15_000 }).toEqual(cannotOpen);
  // One push for the accept, one for the failure; later tries add none.
  await vi.waitFor(() => expect(eveAgain.pushes).toHaveLength(2));
  await turnOff(eveAgain);

  const eveLast = await turnOnFailing(eveAgain, { error: otherKeyError() });
  await expect.poll(() => askStates(eveLast), { timeout: 15_000 }).toEqual(cannotOpen);
  await Promise.all([adaAgain.store.close(), eveLast.store.close()]);
}, 60_000);

it("a failure that can pass keeps the album on its way, and the request goes once the album opens", async () => {
  const { ada, eve } = await eveAccepted();
  const adaAgain = await turnOn(ada, { devices: true });
  const eveAgain = await turnOnFailing(eve, { error: new Error("no space left on device") });
  await expect
    .poll(() => askStates(eveAgain), { timeout: 15_000 })
    .toEqual([{ status: "waiting", accepted: "gettingAlbum" }]);
  await turnOff(eveAgain);

  const eveLast = await turnOn(eveAgain, { devices: true });
  await expectInAlbum(eveLast);
  expect(await askStates(eveLast)).toEqual([]);
  await Promise.all([adaAgain.store.close(), eveLast.store.close()]);
}, 60_000);
