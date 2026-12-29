/** Ben's phone, and phones that only say whose they are: a test decides when, and whether, the proof comes. */
import { join } from "node:path";
import { createPhotoStore } from "../../src/photo-store.ts";
import type { ChannelMessage } from "../../src/membership/records.ts";
import type { P2pEvent } from "../../src/p2p-log.ts";
import type { IdentityProof } from "../../src/ports/drive-store.ts";
import { type FakeStoreDeps, fakeStoreDeps, peerPhone, restarted } from "./fake-store-deps.ts";
import {
  addFakeNode,
  createFakeDriveStore,
  createFakeHub,
  type FakeHub,
  setFakeNodeConnected,
} from "./fake-world.ts";

export const CODE = "c".repeat(64);
export const DECLINED: ChannelMessage = { code: CODE, answer: "declined" };
/** Longer than the pause between two looks at the proof. */
export const NEXT_LOOK_MS = 1_500;

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface UntilOptions {
  /** Named when it never happens. */
  what: string;
}

export async function until(
  done: () => boolean | Promise<boolean>,
  options: UntilOptions,
): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${options.what}`);
    await sleep(10);
  }
}

export async function person(hub: FakeHub) {
  const node = addFakeNode(hub);
  setFakeNodeConnected({ hub, node, connected: true });
  const drives = createFakeDriveStore({ hub, node });
  const drive = await drives.openOwn();
  return {
    identity: drive.key,
    sign: (message: Uint8Array) => drives.signAsIdentity(message),
    /** The proof: this person's own drive says which connection key is theirs. */
    async names(peerKey: string) {
      const device = JSON.stringify({ name: "Ada", swarmKey: peerKey });
      await drive.put("/device.json", Buffer.from(device));
    },
  };
}

interface ConnectOptions {
  hub: FakeHub;
  /** The identity the phone says it is. */
  claims: string;
  /** Whom it connects to. */
  to: { deps: FakeStoreDeps; identity: string };
}

export async function connectAs(options: ConnectOptions) {
  const { hub, claims, to } = options;
  const phone = peerPhone(hub, { identityKey: claims });
  phone.meet(to.deps.drives.discoveryKeyOf(to.identity));
  const met = () => phone.events.find((e) => e.type === "identified");
  await until(() => met() !== undefined, { what: "the two to meet" });
  const conn = met()?.conn ?? 0;
  return {
    peerKey: phone.network.peerKey(),
    say: (message: ChannelMessage) => phone.network.sendAnswer(conn, message),
    /** How often it heard that, by `kind`. */
    heard: (kind: string) =>
      phone.events.filter((e) => {
        return e.type === "answer" && (e.value as { kind?: string }).kind === kind;
      }).length,
    isClosed: () => phone.events.some((e) => e.type === "disconnected"),
    close: () => phone.network.close(),
  };
}

/** Ben waits for an answer of Ada. */
export async function benAsksAda() {
  const hub = createFakeHub();
  const ada = await person(hub);
  const first = fakeStoreDeps({ hub, deviceName: "Ben", isComputer: true });
  const before = createPhotoStore(first);
  await before.ready();
  await before.close();
  const file = join(first.storageDir, "justus.json");
  const saved = JSON.parse(first.fs.readFileSync(file, "utf8"));
  saved.asks = [{ code: CODE, owner: ada.identity, status: "waiting", askedAt: 1 }];
  first.fs.writeFileSync(file, JSON.stringify(saved));

  const changes: { cause?: string; answer?: string }[] = [];
  const events: P2pEvent[] = [];
  /** Whose signatures Ben's phone looked at. */
  const checked = new Set<string>();
  const deps = restarted(first);
  const verify = deps.drives.verifyIdentity.bind(deps.drives);
  deps.drives.verifyIdentity = (proof: IdentityProof) => {
    checked.add(proof.identityKey);
    return verify(proof);
  };
  const ben = createPhotoStore({
    ...deps,
    onChanged: (change) => changes.push(change),
    log: (event: P2pEvent) => events.push(event),
  });
  await ben.ready();
  const { identityDrive } = ben.debugState() as { identityDrive: string };
  return {
    hub,
    ada,
    ben,
    identity: identityDrive,
    checked,
    connects: (claims: string) => connectAs({ hub, claims, to: { deps, identity: identityDrive } }),
    status(): string | undefined {
      return JSON.parse(deps.fs.readFileSync(file, "utf8")).asks[0]?.status;
    },
    /** How often the page heard that the ask got this answer. A yes is not named before the album is here. */
    told: (answer: "accepted" | "declined") => {
      const named = answer === "accepted" ? undefined : answer;
      return changes.filter((change) => change.cause === "ask" && change.answer === named).length;
    },
    logged: (event: string) => events.filter((each) => each.event === event).length,
  };
}
