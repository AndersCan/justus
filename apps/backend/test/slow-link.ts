/** An in-process connection between two drive stores with a set speed and delay, which counts what it carries. */
import NoiseSecretStream from "@hyperswarm/secret-stream";
import { Duplex } from "node:stream";

export type SlowLink = {
  /** Bytes sent from the first store to the second so far. */
  carried(): number;
  cut(): void;
};

export interface SlowLinkOptions {
  /** Speed from the first store to the second. */
  mbit: number;
  /** One way. */
  delayMs: number;
}

type Replicates = { replicate(connection: any): unknown };

const PART = 4 * 1024;

export function slowLink(from: Replicates, to: Replicates, options: SlowLinkOptions): SlowLink {
  const { mbit, delayMs } = options;
  let carried = 0;
  /** When the wire is free again. */
  let free = 0;
  const near: Duplex = new Duplex({
    read() {},
    write(data: Uint8Array, _encoding, done) {
      void send(data).then(() => done(), done);
    },
  });
  const far: Duplex = new Duplex({
    read() {},
    write(data: Uint8Array, _encoding, done) {
      setTimeout(() => near.destroyed || near.push(data), delayMs);
      done();
    },
  });

  async function send(data: Uint8Array): Promise<void> {
    for (let at = 0; at < data.length; at += PART) {
      const part = data.subarray(at, at + PART);
      free = Math.max(free, performance.now()) + (part.length * 8) / (mbit * 1000);
      const wait = free - performance.now();
      if (wait > 1) await new Promise((resolve) => setTimeout(resolve, wait));
      carried += part.length;
      setTimeout(() => far.destroyed || far.push(part), delayMs);
    }
  }

  for (const [store, wire, first] of [
    [from, near, true],
    [to, far, false],
  ] as const) {
    wire.on("error", () => {});
    const connection = new NoiseSecretStream(first, wire as never);
    connection.on("error", () => {});
    store.replicate(connection);
  }
  return {
    carried: () => carried,
    cut() {
      near.destroy();
      far.destroy();
    },
  };
}
