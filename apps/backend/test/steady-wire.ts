/** An in-process connection that can turn into a slow but steady one, by a clock that stands still while this machine works. */
import { Transform } from "node:stream";
import { vi } from "vite-plus/test";

const BLOCK = 64 * 1024;
/** 262 kbit/s. */
const MS_PER_BLOCK = 2_000;

export interface SteadyWireOptions {
  /** How many blocks have reached the reader. */
  blocksHere: () => Promise<number>;
}

export interface SteadyRun<T> {
  result: T;
  /** By the clock of the wire. */
  ms: number;
}

export interface SteadyWire {
  /** Sits on the way from the holder to the reader. */
  wire: Transform;
  /** Runs work with the holder sending 64 kB every 2 s, as long as it has something to send. */
  during<T>(work: () => Promise<T>): Promise<SteadyRun<T>>;
}

interface Message {
  bytes: Uint8Array;
  pass: () => void;
}

function machineTurn(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

export function steadyWire(options: SteadyWireOptions): SteadyWire {
  const waiting: Message[] = [];
  let isSlow = false;
  const wire = new Transform({
    transform(bytes: Uint8Array, _encoding, done) {
      if (isSlow) waiting.push({ bytes, pass: () => done(null, bytes) });
      else done(null, bytes);
    },
  });

  /** One whole message, then the time this machine needs to take it in, which the clock does not count. */
  async function sendMessage(message: Message): Promise<void> {
    const before = await options.blocksHere();
    for (let left = message.bytes.length; left > 0; left -= BLOCK) {
      vi.advanceTimersByTime((Math.min(left, BLOCK) / BLOCK) * MS_PER_BLOCK);
    }
    message.pass();
    const blocks = Math.floor(message.bytes.length / BLOCK);
    while (isSlow && (await options.blocksHere()) < before + blocks) await machineTurn();
  }

  async function during<T>(work: () => Promise<T>): Promise<SteadyRun<T>> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    isSlow = true;
    const started = Date.now();
    try {
      const running = work().finally(() => (isSlow = false));
      running.catch(() => {});
      while (isSlow) {
        const message = waiting.shift();
        if (message) await sendMessage(message);
        else await machineTurn();
      }
      return { result: await running, ms: Date.now() - started };
    } finally {
      vi.useRealTimers();
      for (const message of waiting.splice(0)) message.pass();
    }
  }

  return { wire, during };
}
