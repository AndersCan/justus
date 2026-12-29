/** How much one phone, and all of them together, can have waiting here before they prove whose they are. */
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it } from "vite-plus/test";
import { MAX_WAITING } from "../src/membership/before-proof.ts";
import type { ChannelMessage } from "../src/membership/records.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { albumOf, closeDevices, identityOf, start } from "./fakes/lost-phone.ts";
import { benAsksAda, DECLINED, NEXT_LOOK_MS, sleep, until } from "./fakes/unproven-phone.ts";

const ALBUM = "a".repeat(64);
const MB = 1_000_000;
/** One phone's, just under its limit. */
const NEARLY_FULL = MAX_WAITING / MB - 1;

afterEach(closeDevices);

/** A message with `chars` of text in a field nobody reads. */
function padded(chars: number): ChannelMessage {
  const pad = { pad: "x".repeat(chars) };
  return { kind: "copyDeleted", album: ALBUM, ...pad };
}

function fill(phone: { say(message: ChannelMessage): boolean }, options: { mb: number }): void {
  for (let n = 0; n < options.mb; n++) phone.say(padded(MB - 2_000));
}

it("handles all of the biggest burst an honest phone sends, after the proof", async () => {
  const s = await benAsksAda();
  const phone = await s.connects(s.ada.identity);
  const count = 4_000;
  for (let n = 0; n < count; n++) phone.say(padded(1_750));
  phone.say(DECLINED);
  await sleep(NEXT_LOOK_MS);
  expect([phone.isClosed(), phone.heard("copyDeletedSeen")]).toEqual([false, 0]);
  await s.ada.names(phone.peerKey);
  await until(() => phone.heard("copyDeletedSeen") === count, { what: "every message to count" });
  expect(s.status()).toBe("declined");
  await s.ben.close();
}, 60_000);

for (const { name, message, most } of [
  { name: "very many small messages", message: padded(0), most: MAX_WAITING / 1_000 },
  { name: "a few big ones", message: padded(MB), most: MAX_WAITING / MB },
]) {
  it(`closes a connection that sends ${name}, once, and hears it on the next one`, async () => {
    const s = await benAsksAda();
    const flood = await s.connects(s.ada.identity);
    for (let n = 0; n < most; n++) flood.say(message);
    await until(flood.isClosed, { what: "Ben to close it" });
    expect([s.logged("answer.flood"), flood.heard("copyDeletedSeen")]).toEqual([1, 0]);

    const again = await s.connects(s.ada.identity);
    again.say(DECLINED);
    await s.ada.names(again.peerKey);
    await until(() => s.status() === "declined", { what: "the answer to count" });
    await s.ben.close();
  }, 60_000);
}

it("closes the fullest of many connections that are too much together, and not a friend's", async () => {
  const s = await benAsksAda();
  const friend = await s.connects(s.ada.identity);
  friend.say(DECLINED);
  const strangers: Awaited<ReturnType<typeof s.connects>>[] = [];
  for (const each of ["1", "2", "3", "4"]) {
    const stranger = await s.connects(each.repeat(64));
    fill(stranger, { mb: NEARLY_FULL });
    strangers.push(stranger);
  }
  await until(() => strangers.filter((each) => each.isClosed()).length === 2, {
    what: "two of the four to be closed",
  });
  expect(friend.isClosed()).toBe(false);
  await s.ada.names(friend.peerKey);
  await until(() => s.status() === "declined", { what: "the friend's answer to count" });
  await s.ben.close();
}, 60_000);

it("counts nothing any more for a connection that closed or was heard", async () => {
  const s = await benAsksAda();
  for (let n = 0; n < 3; n++) {
    const phone = await s.connects(s.ada.identity);
    fill(phone, { mb: NEARLY_FULL });
    await sleep(100);
    await phone.close();
  }
  for (let n = 0; n < 3; n++) {
    const phone = await s.connects(s.ada.identity);
    fill(phone, { mb: NEARLY_FULL });
    await sleep(100);
    await s.ada.names(phone.peerKey);
    await until(() => phone.heard("copyDeletedSeen") === NEARLY_FULL, { what: "all to count" });
  }
  expect(s.logged("answer.flood")).toBe(0);
  await s.ben.close();
}, 60_000);

it("gives the memory back when the connection closes", async () => {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  function usedMb(): number {
    gc();
    return process.memoryUsage().heapUsed / MB;
  }
  const s = await benAsksAda();
  const phone = await s.connects(s.ada.identity);
  const before = usedMb();
  fill(phone, { mb: NEARLY_FULL });
  await sleep(300);
  expect(usedMb() - before).toBeGreaterThan(NEARLY_FULL - 3);
  await phone.close();
  await sleep(100);
  expect(usedMb() - before).toBeLessThan(3);
  await s.ben.close();
}, 60_000);

it("a friend's phone sends its answer again after a flood closed the connection", async () => {
  const hub = createFakeHub();
  const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
  const deps = fakeStoreDeps({ hub, deviceName: "Ben" });
  const adas = identityOf(ada);
  /** Ada's drive, as Ben's phone reads it, does not name her connection yet. */
  let isLate = false;
  const open = deps.drives.open.bind(deps.drives);
  const slowed = new WeakSet<Drive>();
  deps.drives.open = async (...asked: Parameters<DriveStore["open"]>) => {
    const opened = await open(...asked);
    const [error, drive] = opened;
    if (error || asked[0] !== adas || slowed.has(drive)) return opened;
    slowed.add(drive);
    const readSmall = drive.readSmall.bind(drive);
    drive.readSmall = async (...args: Parameters<Drive["readSmall"]>) => {
      return isLate && args[0] === "/device.json" ? null : readSmall(...args);
    };
    return opened;
  };
  const ben = await start(deps);
  await ada.store.createFolder("Trip");
  const { id } = albumOf(ada);
  const code = (await ada.store.folders()).folders[0]?.invite?.code ?? "";
  await ben.store.ask({ code, owner: adas });
  let requester = "";
  await until(
    async () => {
      requester = (await ada.store.requests()).requests[0]?.requesterKey ?? "";
      return requester !== "";
    },
    { what: "Ada to see the ask" },
  );
  type Conn = { conn: number; identityKey: string };
  const connTo = (device: typeof ada, identity: string) => {
    const { connections } = device.store.debugState() as { connections: Conn[] };
    return connections.find(({ identityKey }) => identityKey === identity)?.conn;
  };
  let topics = 0;
  async function reconnected() {
    // The fakes look for each other when somebody joins a topic.
    ada.deps.network.join(String((topics += 1)).padStart(64, "0"), { server: false });
    await until(() => connTo(ben, adas) !== undefined, { what: "the two to meet again" });
  }
  const status = () => {
    const text = String(deps.fs.readFileSync(join(deps.storageDir, "justus.json"), "utf8"));
    return JSON.parse(text).asks[0]?.status;
  };

  isLate = true;
  deps.network.drop(connTo(ben, adas) ?? 0);
  await reconnected();
  await ada.store.respond(id, requester, false);
  await sleep(NEXT_LOOK_MS);
  expect(status()).toBe("waiting");
  const conn = connTo(ada, identityOf(ben)) ?? 0;
  for (let n = 0; n <= NEARLY_FULL + 1; n++) ada.deps.network.sendAnswer(conn, padded(MB));
  await until(() => connTo(ben, adas) === undefined, { what: "Ben to close it" });
  await reconnected();
  isLate = false;
  await until(() => status() === "declined", { what: "Ada's answer to arrive after all" });
}, 60_000);
