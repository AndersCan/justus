/**
 * The lazy-media route contract (#200): a photo route keeps serving after a
 * client drops the connection mid-body (the grid cancels loads as it scrolls).
 * Written once and run against Node http + fs (vitest) and the real loopback
 * server + bare-fs (Bare), where an unhandled read-stream error kills the
 * backend.
 *
 * Portable on purpose: no test-runner or Node built-in imports, so esbuild can bundle
 * it for Bare. A runtime supplies a {@link LazyMediaWorld} and a `Check`.
 */
import type { LoopbackServer } from "@ekrooh/bare/runtime";
import { createLazyMedia } from "../../src/lazy-media.ts";
import type { RangeStream } from "../../src/ports/drive-store.ts";
import type { Files, Paths } from "../../src/ports/files.ts";
import type { Check } from "../p2p-scenarios.ts";

export type LazyMediaWorld = {
  fs: Files;
  path: Paths;
  /** A fresh, empty directory that exists. */
  dir: string;
  server: Pick<LoopbackServer, "registerRoute">;
  /** Fetches `path`; with `abortAfterBytes`, drops the connection once that many body bytes arrived. */
  get(
    path: string,
    abortAfterBytes?: number,
  ): Promise<{ status: number; bytes: number; aborted: boolean }>;
  /** Asks for `path` and returns the function that drops the connection before an answer came. */
  ask(path: string): () => void;
};

export type LazyMediaCase = {
  name: string;
  run(world: LazyMediaWorld, t: Check): Promise<void>;
};

const SIZE = 8 * 1024 * 1024;

/** The same files, with a count of the photo files that are open for reading. */
function countingReads(files: Files) {
  let open = 0;
  let opened = 0;
  const counted = {
    statSync: (file: string) => files.statSync(file),
    createReadStream(file: string) {
      const stream = files.createReadStream(file);
      open += 1;
      opened += 1;
      stream.on("close", () => {
        open -= 1;
      });
      return stream;
    },
  };
  return { fs: counted, open: () => open, opened: () => opened };
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const cases: LazyMediaCase[] = [
  {
    name: "L1 keeps serving after a client aborts mid-body",
    async run(world, t) {
      const { fs, path, dir, server } = world;
      const file = path.join(dir, "big.bin");
      fs.writeFileSync(file, new Uint8Array(SIZE));
      createLazyMedia(server as LoopbackServer, fs).serve("/photo/big", {
        mime: "application/octet-stream",
        open: async () => file,
      });

      const errors: string[] = [];
      const original = console.error;
      console.error = (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
      };
      try {
        const cut = await world.get("/photo/big", 64 * 1024);
        t.ok(cut.aborted, "first request was aborted mid-body");
        t.ok(cut.bytes < SIZE, "first request got only part of the body");

        // Give the server time to notice the closed socket and tear the pipe down.
        await new Promise((r) => setTimeout(r, 300));

        const whole = await world.get("/photo/big");
        t.eq([whole.status, whole.bytes], [200, SIZE], "second request served in full");
      } finally {
        console.error = original;
      }
      t.eq(errors, [], "a client abort is not logged");
    },
  },
  {
    name: "L2 leaves no file open for a photo that was left before it was fetched",
    async run(world, t) {
      const { fs, path, dir, server } = world;
      const file = path.join(dir, "late.bin");
      fs.writeFileSync(file, new Uint8Array(SIZE));
      const reads = countingReads(fs);
      let asked = 0;
      let arrive = () => {};
      const fetched = new Promise<void>((resolve) => {
        arrive = resolve;
      });
      createLazyMedia(server as LoopbackServer, reads.fs).serve("/photo/late", {
        mime: "application/octet-stream",
        async open() {
          asked += 1;
          await fetched;
          return file;
        },
      });

      const drops = Array.from({ length: 5 }, () => world.ask("/photo/late"));
      for (let turn = 0; asked < drops.length && turn < 100; turn += 1) await pause(20);
      t.eq(asked, drops.length, "every load asked for the photo");
      for (const drop of drops) drop();
      await pause(300);
      arrive();
      await pause(300);
      t.eq(reads.open(), 0, "files left open");

      const whole = await world.get("/photo/late");
      t.eq([whole.status, whole.bytes], [200, SIZE], "a later load is served in full");
      await pause(100);
      t.eq([reads.opened(), reads.open()], [1, 0], "files opened, files left open");
    },
  },
  {
    name: "L3 a photo file that cannot be opened ends its own answer only",
    async run(world, t) {
      const { fs, path, dir, server } = world;
      const file = path.join(dir, "photo.bin");
      fs.writeFileSync(file, new Uint8Array(SIZE));
      let isBroken = true;
      const files = {
        statSync: (name: string) => fs.statSync(name),
        createReadStream: (name: string) => fs.createReadStream(isBroken ? `${name}.gone` : name),
      };
      createLazyMedia(server as LoopbackServer, files).serve("/photo/broken", {
        mime: "application/octet-stream",
        open: () => Promise.resolve(file),
      });

      const original = console.error;
      console.error = () => {};
      try {
        const drop = world.ask("/photo/broken");
        await pause(300);
        drop();
      } finally {
        console.error = original;
      }

      isBroken = false;
      const whole = await world.get("/photo/broken");
      t.eq([whole.status, whole.bytes], [200, SIZE], "the next load is served in full");
    },
  },
  {
    name: "L4 a photo streamed from its drive is served whole, and its read ends when a client aborts",
    async run(world, t) {
      const { fs, path, dir, server } = world;
      const file = path.join(dir, "original.bin");
      fs.writeFileSync(file, new Uint8Array(SIZE));
      const reads = countingReads(fs);
      createLazyMedia(server as LoopbackServer, reads.fs).serve("/photo/original", {
        mime: "application/octet-stream",
        open: () =>
          Promise.resolve({
            size: SIZE,
            stream: () =>
              Promise.resolve(reads.fs.createReadStream(file) as unknown as RangeStream),
          }),
      });

      const cut = await world.get("/photo/original", 64 * 1024);
      t.ok(cut.bytes < SIZE, "the aborted request got only part of the body");
      await pause(300);
      t.eq([reads.opened(), reads.open()], [1, 0], "reads started, reads under way");

      const whole = await world.get("/photo/original");
      t.eq([whole.status, whole.bytes], [200, SIZE], "the next request is served in full");
      await pause(100);
      t.eq([reads.opened(), reads.open()], [2, 0], "reads started, reads under way");
    },
  },
];
