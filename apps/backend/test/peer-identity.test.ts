import c from "compact-encoding";
import Protomux from "protomux";
import { Duplex } from "node:stream";
import { describe, expect, test } from "vite-plus/test";
import { greetPeer, IDENTITY_PROTOCOL } from "../src/adapters/peer-identity.ts";

/** Two ends of one in-memory connection: what one writes, the other reads. */
function pipe(): [Duplex, Duplex] {
  const ends: Duplex[] = [];
  for (let i = 0; i < 2; i++) {
    ends.push(
      new Duplex({
        read() {},
        write(chunk, _encoding, done) {
          ends[1 - i].push(chunk);
          done();
        },
      }),
    );
  }
  return [ends[0], ends[1]];
}

/** A peer which opens the identity channel and greets with each key in turn. */
function greetAs(conn: Duplex, keys: Uint8Array[]): void {
  const mux = Protomux.from(conn);
  const channel = mux.createChannel({
    protocol: IDENTITY_PROTOCOL,
    unique: true,
    onopen() {
      for (const key of keys) message.send(key);
    },
  });
  if (!channel) throw new Error("identity channel already open");
  const message = channel.addMessage({ encoding: c.fixed32 });
  channel.open();
}

const idA = new Uint8Array(32).fill(0xaa);
const idB = new Uint8Array(32).fill(0xbb);
const idOwn = new Uint8Array(32).fill(0x11);
const hex = (key: Uint8Array) => Buffer.from(key).toString("hex");

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 100));
}

describe("greetPeer", () => {
  test("a repeat of the same identity key is ignored", async () => {
    const [mine, theirs] = pipe();
    const seen: string[] = [];
    greetPeer(mine, idOwn, (key) => seen.push(hex(key)));
    greetAs(theirs, [idA, idA]);
    await settle();
    expect(seen).toEqual([hex(idA)]);
    expect(mine.destroyed).toBe(false);
    mine.destroy();
    theirs.destroy();
  });

  test("a second, different identity key closes the connection and is never reported", async () => {
    const [mine, theirs] = pipe();
    const seen: string[] = [];
    greetPeer(mine, idOwn, (key) => seen.push(hex(key)));
    greetAs(theirs, [idA, idB]);
    await settle();
    expect(seen).toEqual([hex(idA)]);
    expect(mine.destroyed).toBe(true);
    mine.destroy();
    theirs.destroy();
  });
});
