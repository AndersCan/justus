/** An unproven phone that floods another one over a real swarm, and the answer that arrives on its next connection. */
import c from "compact-encoding";
import Protomux from "protomux";
import { afterAll, beforeAll, expect, it } from "vite-plus/test";
import { createHyperDriveStore } from "../src/adapters/hyper-drive-store.ts";
import { createHyperPeerNetwork } from "../src/adapters/hyper-peer-network.ts";
import { ANSWER_PROTOCOL } from "../src/adapters/peer-answer.ts";
import { MAX_WAITING } from "../src/membership/before-proof.ts";
import type { PeerEvent } from "../src/ports/peer-network.ts";
import { eventually, type Net, realNet } from "./real-peers.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

const CODE = "c".repeat(64);
const MB = 1_000_000;

let net: Net;
beforeAll(async () => {
  net = await realNet();
}, 60_000);
afterAll(() => net.destroy(), 60_000);

it("closes the flooding connection, meets the phone again, and hears its answer after the proof", async () => {
  const ben = await net.peer("Ben");
  const drives = createHyperDriveStore(makeTmpDir("justus-before-proof-"));
  await drives.ready();
  const own = await drives.openOwn();
  const network = createHyperPeerNetwork({
    bootstrap: net.bootstrap as string[],
    replicate: (conn, mayOffer) => drives.replicate(conn, mayOffer),
    identity: drives,
  });
  const events: PeerEvent[] = [];
  network.start(own.key, (event: PeerEvent) => events.push(event));
  const connsMet = () => events.flatMap((e) => (e.type === "identified" ? [e.conn] : []));
  const closed = () => events.filter((e) => e.type === "disconnected").length;
  const [refused] = await ben.store.ask({ code: CODE, owner: own.key });
  expect(refused).toBeNull();
  const status = async () => (await ben.store.folders()).asks.map((ask) => ask.status);

  network.join(drives.discoveryKeyOf(ben.store.identity() ?? ""), { server: true });
  await eventually(
    async () => connsMet().length,
    (n) => n === 1,
    "the two to meet",
    30_000,
  );
  const [first = 0] = connsMet();
  const isSaid = async () => network.sendAnswer(first, { code: CODE, answer: "declined" });
  await eventually(isSaid, Boolean, "the channel to open", 10_000);
  await new Promise((resolve) => setTimeout(resolve, 2_000));
  expect([await status(), closed()]).toEqual([["waiting"], 0]);

  const album = "a".repeat(64);
  const padded = { kind: "copyDeleted" as const, album, pad: "x".repeat(MB) };
  for (let n = 0; n <= MAX_WAITING / MB; n++) network.sendAnswer(first, padded);
  await eventually(
    async () => closed(),
    (n) => n === 1,
    "Ben to close it",
    30_000,
  );
  expect(ben.events.filter(({ event }) => event === "answer.flood")).toHaveLength(1);
  expect(await status()).toEqual(["waiting"]);

  await eventually(
    async () => connsMet().length,
    (n) => n === 2,
    "the swarm to connect",
    60_000,
  );
  const next = connsMet()[1] ?? 0;
  const isSaidAgain = async () => network.sendAnswer(next, { code: CODE, answer: "declined" });
  await eventually(isSaidAgain, Boolean, "the next channel to open", 10_000);
  const device = JSON.stringify({ name: "Ada", swarmKey: network.peerKey() });
  await own.put("/device.json", Buffer.from(device));
  await eventually(status, ([ask]) => ask === "declined", "the answer to count", 30_000);
  await network.close();
  await drives.close();
}, 180_000);

interface RawChannel {
  addMessage(options: { encoding: unknown }): { send(text: string): boolean };
  open(): void;
}

/** The errors nothing caught, from now until the returned function is called. */
function catchUncaught(): () => string[] {
  const caught: string[] = [];
  const before = process.listeners("uncaughtException");
  function note(error: Error): void {
    caught.push(error.name);
  }
  process.removeAllListeners("uncaughtException");
  process.on("uncaughtException", note);
  return () => {
    process.off("uncaughtException", note);
    for (const listener of before) process.on("uncaughtException", listener);
    return caught;
  };
}

it.each([
  { what: "is no JSON", text: "{" },
  { what: "is empty", text: "" },
  { what: "is nested very deep", text: `${"[".repeat(20_000)}${"]".repeat(20_000)}` },
])(
  "a message that $what closes the connection",
  async ({ text }) => {
    const ben = await net.peer("Ben");
    const drives = createHyperDriveStore(makeTmpDir("justus-before-proof-"));
    await drives.ready();
    const own = await drives.openOwn();
    let isOpen = false;
    let message: ReturnType<RawChannel["addMessage"]> | undefined;
    const network = createHyperPeerNetwork({
      bootstrap: net.bootstrap as string[],
      replicate: (conn, mayOffer) => drives.replicate(conn, mayOffer),
      identity: drives,
      openAnswers(conn: { destroy(): void }) {
        const channel: RawChannel = Protomux.from(conn).createChannel({
          protocol: ANSWER_PROTOCOL,
          unique: true,
          onopen() {
            isOpen = true;
          },
        });
        message = channel.addMessage({ encoding: c.string });
        channel.open();
        return { send: () => false };
      },
    });
    const events: PeerEvent[] = [];
    network.start(own.key, (event: PeerEvent) => events.push(event));
    network.join(drives.discoveryKeyOf(ben.store.identity() ?? ""), { server: true });
    await eventually(async () => isOpen, Boolean, "the channel to open", 30_000);
    const uncaught = catchUncaught();
    try {
      message?.send(text);
      const isClosed = async () => events.some((event) => event.type === "disconnected");
      await eventually(isClosed, Boolean, "Ben to close it", 10_000);
    } finally {
      expect(uncaught()).toEqual([]);
    }
    const [failed] = await ben.store.createFolder("Trip");
    expect(failed).toBeNull();
    await network.close();
    await drives.close();
  },
  60_000,
);
