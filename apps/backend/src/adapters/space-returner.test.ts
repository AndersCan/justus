import { describe, expect, it } from "vite-plus/test";
import { type CompactOptions, returnSpace } from "./space-returner";

const MEGABYTE = 1_000_000;

interface StoreSetup {
  keptBytes: number;
  freeBytes: number | undefined;
  /** What the store takes after each pass; the last one stays. */
  heldAfter: number[];
}

function storeOf(setup: StoreSetup) {
  const passes: (number | "cheap")[] = [];
  const deps = {
    async compact(options: CompactOptions) {
      passes.push(options.blobGarbageCollectionAgeCutoff ?? "cheap");
    },
    async sizes() {
      const at = Math.min(passes.length, setup.heldAfter.length) - 1;
      return { heldBytes: setup.heldAfter[at] ?? 0, keptBytes: setup.keptBytes };
    },
    freeBytes: () => setup.freeBytes,
    isClosing: () => false,
  };
  return { deps, passes };
}

describe("returnSpace", () => {
  it("stops after the cheap pass when that gave everything back", async () => {
    const { deps, passes } = storeOf({
      keptBytes: 100 * MEGABYTE,
      freeBytes: 0,
      heldAfter: [110 * MEGABYTE],
    });
    expect(await returnSpace(deps)).toBe("given");
    expect(passes).toEqual(["cheap"]);
  });

  it("copies step by step until the store is tidy", async () => {
    const { deps, passes } = storeOf({
      keptBytes: 100 * MEGABYTE,
      freeBytes: 165 * MEGABYTE,
      heldAfter: [300 * MEGABYTE, 250 * MEGABYTE, 180 * MEGABYTE, 105 * MEGABYTE],
    });
    expect(await returnSpace(deps)).toBe("given");
    expect(passes).toEqual(["cheap", 0.25, 0.25, 0.5]);
  });

  it("copies nothing when what is kept and 64 MB do not fit", async () => {
    const { deps, passes } = storeOf({
      keptBytes: 100 * MEGABYTE,
      freeBytes: 164 * MEGABYTE,
      heldAfter: [300 * MEGABYTE],
    });
    expect(await returnSpace(deps)).toBe("owed");
    expect(passes).toEqual(["cheap"]);
  });

  it("copies nothing when the free space is not known", async () => {
    const { deps, passes } = storeOf({
      keptBytes: 100 * MEGABYTE,
      freeBytes: undefined,
      heldAfter: [300 * MEGABYTE],
    });
    expect(await returnSpace(deps)).toBe("owed");
    expect(passes).toEqual(["cheap"]);
  });

  it("owes the rest after the last pass", async () => {
    const { deps, passes } = storeOf({
      keptBytes: 100 * MEGABYTE,
      freeBytes: 999 * MEGABYTE,
      heldAfter: [300 * MEGABYTE],
    });
    expect(await returnSpace(deps)).toBe("owed");
    expect(passes).toEqual(["cheap", 0.25, 0.25, 0.5, 1]);
  });

  it("starts no further pass once the store closes", async () => {
    const { deps, passes } = storeOf({
      keptBytes: 100 * MEGABYTE,
      freeBytes: 999 * MEGABYTE,
      heldAfter: [300 * MEGABYTE],
    });
    expect(await returnSpace({ ...deps, isClosing: () => true })).toBe("owed");
    expect(passes).toEqual(["cheap"]);
  });
});
