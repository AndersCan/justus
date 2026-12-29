/** What somebody gets while the Admin, who just blocked them, waits for word from their phone. That can take 35 s. */
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { createPhotoStore } from "../src/photo-store.ts";
import type { PeerEvent, PeerNetwork } from "../src/ports/peer-network.ts";
import { restarted } from "./fakes/fake-store-deps.ts";
import { setFakeNodeConnected } from "./fakes/fake-world.ts";
import {
  block,
  eveAccepted,
  expectInAlbum,
  type Phone,
  photosOn,
  savedAlbum,
  turnOff,
  turnOn,
} from "./fakes/limited-phone.ts";

const PATIENT = { timeout: 10_000 };
const DEVICE = "/device.json";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface SlowStartOptions {
  /** Whose phone is slow to prove who they are, and silent when asked what is new. */
  identity: string;
}

/** The Admin's app starts. Their proof waits for `prove`, and what their phone has now is not known before `endWait`. */
async function startSlow({ hub, node, deps: before }: Phone, options: SlowStartOptions) {
  const { identity } = options;
  const proof = Promise.withResolvers<void>();
  const word = Promise.withResolvers<void>();
  let isAsked = false;
  setFakeNodeConnected({ hub, node, connected: true });
  const deps = restarted(before);
  const open = deps.drives.open.bind(deps.drives);
  deps.drives.open = async (...args: Parameters<typeof open>) => {
    const opened = await open(...args);
    const [, drive] = opened;
    if (drive?.key !== identity) return opened;
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (...asked: Parameters<typeof readSmall>) => {
      if (asked[0] === DEVICE) await proof.promise;
      return readSmall(...asked);
    };
    drive.updateFrom = async () => {
      isAsked = true;
      await word.promise;
      return false;
    };
    return opened;
  };
  // Without their own "in" note, only their drives tell whether they are in the album.
  const start = deps.network.start.bind(deps.network);
  deps.network.start = (...[identityKey, onEvent, ...rest]: Parameters<PeerNetwork["start"]>) => {
    start(
      identityKey,
      (event: PeerEvent) => {
        const { kind } = (event.type === "answer" ? event.value : {}) as { kind?: string };
        if (kind !== "membershipNote") onEvent(event);
      },
      ...rest,
    );
  };
  const said: string[] = [];
  const send = deps.network.sendAnswer.bind(deps.network);
  deps.network.sendAnswer = (...args: Parameters<typeof send>) => {
    said.push(JSON.stringify(args[1]));
    return send(...args);
  };
  const store = createPhotoStore(deps);
  await store.ready();
  const admin: Phone = { hub, node, deps, store };
  return {
    admin,
    /** Everything this phone sent, as text. */
    said,
    prove: proof.resolve,
    endWait: word.resolve,
    waits: () => expect.poll(() => isAsked, PATIENT).toBe(true),
  };
}

interface ServesOptions {
  identity: string;
}

/** Whether the network of this phone gives the album to `identity` now. */
function serves(server: Phone, options: ServesOptions): boolean | undefined {
  const { identity } = options;
  const { deps, node } = server;
  const discoveryKey = deps.drives.discoveryKeyOf(savedAlbum(deps).shareKey ?? "");
  return node.mayServe?.({ identity, discoveryKey });
}

function standingOf(identity: string, admin: Phone) {
  const { answers, notes } = savedAlbum(admin.deps);
  return [answers?.[identity], notes?.[identity]?.state];
}

it("a yes that was not collected gives nothing from the block on, also while their phone restarts", async () => {
  const { ada, eve, eveId } = await eveAccepted();
  const { admin, prove, endWait, waits } = await startSlow(ada, { identity: eveId });
  function isServed(): boolean | undefined {
    return serves(admin, { identity: eveId });
  }
  const first = await turnOn(eve, { devices: true });
  // Her phone has said whose it is, and not proved it: the yes is still here.
  await wait(200);
  expect(isServed()).toBe(true);
  block(admin, { identity: eveId });
  await waits();
  await turnOff(first);
  const back = await turnOn(first, { devices: true });
  await expect.poll(isServed, { timeout: 1_000 }).toBe(false);

  const given: number[] = [];
  const watch = setInterval(() => {
    if (isServed()) given.push(Date.now());
  }, 5);
  prove();
  await wait(500);
  endWait();
  await wait(1_000);
  clearInterval(watch);
  expect(given).toEqual([]);
  expect((await back.store.folders()).folders).toEqual([]);
  await Promise.all([admin.store.close(), back.store.close()]);
}, 30_000);

/** What happens before the Admin's phone has word from theirs. */
type Meanwhile = "nothing more" | "the Admin's app stops" | "their phone goes away";

it.each<{ meanwhile: Meanwhile }>([
  { meanwhile: "nothing more" },
  { meanwhile: "the Admin's app stops" },
  { meanwhile: "their phone goes away" },
])(
  "somebody in the album is never told that they are out by a block, and has the album afterwards: $meanwhile",
  async ({ meanwhile }) => {
    const { ada, eve, eveId, eveKey, id } = await eveAccepted();
    const before = await turnOn(ada, { devices: true });
    let who = await turnOn(eve, { devices: true });
    await expectInAlbum(who);
    await expect.poll(() => standingOf(eveId, before), PATIENT).toEqual(["accepted", "in"]);
    await turnOff(before);

    const slow = await startSlow(before, { identity: eveId });
    let { admin } = slow;
    slow.prove();
    await wait(200);
    block(admin, { identity: eveId });
    await slow.waits();
    async function expectStillIn(): Promise<void> {
      expect(standingOf(eveId, admin)).toEqual(["accepted", "in"]);
      expect((await admin.store.status()).members.map(({ key }: { key: string }) => key)).toContain(
        eveKey,
      );
      await expectInAlbum(who);
      expect(savedAlbum(who.deps).notes?.[eveId]?.state).toBe("in");
    }
    await wait(500);
    await expectStillIn();

    if (meanwhile === "the Admin's app stops") {
      await turnOff(admin);
      admin = await turnOn(admin, { devices: true });
    }
    if (meanwhile === "their phone goes away") await turnOff(who);
    slow.endWait();
    await wait(500);
    if (meanwhile === "their phone goes away") {
      expect(standingOf(eveId, admin)).toEqual(["accepted", "in"]);
      who = await turnOn(who, { devices: true });
    }
    await expect.poll(() => serves(admin, { identity: eveId }), PATIENT).toBe(true);
    const file = join(admin.deps.cacheDir, "new.jpg");
    admin.deps.fs.writeFileSync(file, new Uint8Array([1, 2, 3]));
    expect((await admin.store.add(file, "after-block.jpg", id))[0]).toBeNull();
    await expect.poll(() => photosOn(who), PATIENT).toEqual(["after-block.jpg"]);
    await expectStillIn();
    const outs = slow.said.filter((text) => /declined|removed|\\"state\\":\\"out\\"/.test(text));
    expect(outs).toEqual([]);
    await Promise.all([admin.store.close(), who.store.close()]);
  },
  30_000,
);
