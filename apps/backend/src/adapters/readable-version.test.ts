import { expect, it } from "vite-plus/test";
import { createReadableVersions, type Need } from "./readable-version";

class BlockNotAvailable extends Error {
  code = "BLOCK_NOT_AVAILABLE";
}

interface FakeDriveOptions {
  /** Blocks of the index here at the start. */
  here: number[];
  length: number;
}

/** A drive with an index of numbered blocks and nobody connected. */
function fakeDrive(options: FakeDriveOptions) {
  const here = new Set(options.here);
  const core = {
    length: options.length,
    contiguousLength: 0,
    peers: [],
    has: async (block: number) => here.has(block),
  };
  function checkout(version: number) {
    return { version, ready: async () => {}, close: async () => {} };
  }
  return { here, raw: { core, checkout } };
}

it("looks again when a block comes just after the lookup missed it", async () => {
  const { here, raw } = fakeDrive({ here: [2], length: 3 });
  const need: Need = async (_from, { onseq }) => {
    onseq?.(1);
    if (here.has(1)) return undefined;
    // It comes now, before anybody checks which block was missing.
    here.add(1);
    throw new BlockNotAvailable();
  };

  const version = await createReadableVersions(raw, { onLate() {} }).find({ need, waitMs: 0 });

  expect(version).toBe(3);
});

it("gives on an error that is not about a missing block", async () => {
  const { raw } = fakeDrive({ here: [2], length: 3 });
  const need: Need = async () => {
    throw new Error("broken index");
  };

  const found = createReadableVersions(raw, { onLate() {} }).find({ need, waitMs: 0 });

  await expect(found).rejects.toThrow("broken index");
});
