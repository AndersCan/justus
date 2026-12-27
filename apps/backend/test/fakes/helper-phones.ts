/** Phones on fakes for the flows through a helper: what each sent and logged, and a drive store whose answers a test can cut. */
import type { ChannelMessage } from "../../src/membership/records.ts";
import type { P2pEvent } from "../../src/p2p-log.ts";
import { createPhotoStore } from "../../src/photo-store.ts";
import type { Drive, DriveStore } from "../../src/ports/drive-store.ts";
import { connectionsWith, identityOf } from "../help-messages.ts";
import { type FakeStoreDeps, fakeStoreDeps, restarted } from "./fake-store-deps.ts";
import type { FakeHub } from "./fake-world.ts";

const realNow = Date.now;
const running = new Set<{ stop(): Promise<void> }>();

export async function stopAll(): Promise<void> {
  await Promise.all([...running].map((phone) => phone.stop()));
  Date.now = realNow;
}

/** What a phone cannot get from the others while it is named here. */
export interface Cut {
  /** Keys of drives whose index does not arrive whole. */
  drives: Set<string>;
}

export async function startPhone(before: FakeStoreDeps) {
  const sent: ChannelMessage[] = [];
  const events: P2pEvent[] = [];
  const cut: Cut = { drives: new Set() };
  const drives: DriveStore = Object.create(before.drives);
  drives.open = async (key: string, options: Parameters<DriveStore["open"]>[1]) => {
    const opened = await before.drives.open(key, options);
    if (opened[0]) return opened;
    const drive: Drive = Object.create(opened[1]);
    drive.fetchIndex = (limits: { timeoutMs: number }) =>
      cut.drives.has(key) ? Promise.resolve("timedOut") : opened[1].fetchIndex(limits);
    return [null, drive];
  };
  const deps = { ...before, drives, log: (event: P2pEvent) => void events.push(event) };
  const { network } = deps;
  const { sendAnswer } = network;
  network.sendAnswer = (conn: number, message: ChannelMessage) => {
    const isSent = sendAnswer(conn, message);
    if (isSent) sent.push(message);
    return isSent;
  };
  const store = createPhotoStore(deps);
  const phone = {
    deps: before,
    drives,
    network,
    store,
    sent,
    events,
    cut,
    async stop() {
      running.delete(phone);
      await store.close();
    },
  };
  running.add(phone);
  await store.ready();
  return phone;
}

export type HelperPhone = Awaited<ReturnType<typeof startPhone>>;

export function phoneOn(hub: FakeHub, deviceName: string): Promise<HelperPhone> {
  return startPhone(fakeStoreDeps({ hub, deviceName, driveOpenTimeoutMs: 500 }));
}

/** The same phone on again, on what it saved. */
export async function startAgain(phone: HelperPhone): Promise<HelperPhone> {
  await phone.stop();
  return startPhone(restarted(phone.deps));
}

export async function until(isDone: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!(await isDone())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Every phone's clock is `ms` ahead of the real time from now on, until {@link stopAll}. */
export function setClocksAhead(ms: number): void {
  Date.now = () => realNow() + ms;
}

/** Long enough for what was sent to be handled, when a test says that nothing comes of it. */
export function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 600));
}

export function savedFile(phone: HelperPhone, name: string): string {
  const { fs, path, storageDir } = phone.deps;
  const file = path.join(storageDir, name);
  return fs.existsSync(file) ? String(fs.readFileSync(file, "utf8")) : "";
}

export function meeting(phone: HelperPhone, other: HelperPhone): Promise<void> {
  const identity = identityOf(other);
  return until(() => connectionsWith(phone, identity).length > 0, "two phones to meet");
}
