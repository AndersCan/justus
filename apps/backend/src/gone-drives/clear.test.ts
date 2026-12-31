/** Other people's drives of an album put away are cleared by its saved keys, and only then. */
import { expect, it } from "vite-plus/test";
import type { DriveStore, StoredDrive } from "../ports/drive-store.ts";
import { clearGoneDrives, type GoneDrivesJob, savedRecordFor } from "./clear.ts";

type Drives = Pick<DriveStore, "drivesUnder" | "purge">;

interface DiskOptions {
  own?: string[];
}

/** A disk with drives under the album key: `others` are other people's, `options.own` is this phone's. */
function disk(others: string[], options: DiskOptions = {}) {
  const purged: string[] = [];
  const drives: Drives = {
    drivesUnder: () =>
      Promise.resolve<StoredDrive[]>([
        ...(options.own ?? []).map((key) => ({ key, isOwn: true })),
        ...others.map((key) => ({ key, isOwn: false })),
      ]),
    purge: (key) => {
      purged.push(key);
      return Promise.resolve();
    },
  };
  return { drives, purged };
}

const albumKeys = ["aa".repeat(32)];

function job(over: Partial<GoneDrivesJob> = {}): GoneDrivesJob {
  return { albumKeys, keep: new Set<string>(), joinedAgain: () => false, ...over };
}

it("purges other people's drives found under the saved key, keeps own and the share key", async () => {
  const { drives, purged } = disk(["cleo", "shareKey"], { own: ["own"] });
  const outcome = await clearGoneDrives(drives, job({ keep: new Set(["shareKey"]) }));
  expect(outcome).toBe("cleared");
  expect(purged).toEqual(["cleo"]);
});

it("does nothing when the album is on this phone again", async () => {
  const { drives, purged } = disk(["cleo"]);
  expect(await clearGoneDrives(drives, job({ joinedAgain: () => true }))).toBe("joined");
  expect(purged).toEqual([]);
});

it("stops when the album is joined again during the scan", async () => {
  const { drives, purged } = disk(["cleo", "dan"]);
  let asked = 0;
  const outcome = await clearGoneDrives(
    drives,
    job({
      joinedAgain: () => {
        asked += 1;
        return asked > 2;
      },
    }),
  );
  expect(outcome).toBe("joined");
  expect(purged).toEqual(["cleo"]);
});

it("keeps the drives when the disk cannot be read", async () => {
  const { drives, purged } = disk(["cleo"]);
  drives.drivesUnder = () => Promise.reject(new Error("the disk does not answer"));
  expect(await clearGoneDrives(drives, job())).toBe("failed");
  expect(purged).toEqual([]);
});

it("reports a failed purge and clears the rest at the next start", async () => {
  const { drives, purged } = disk(["cleo", "dan"]);
  let failOnce = true;
  drives.purge = (key) => {
    if (failOnce && key === "cleo") {
      failOnce = false;
      return Promise.reject(new Error("busy"));
    }
    purged.push(key);
    return Promise.resolve();
  };
  expect(await clearGoneDrives(drives, job())).toBe("failed");
  expect(purged).toEqual(["dan"]);
  expect(await clearGoneDrives(drives, job())).toBe("cleared");
  expect(purged).toEqual(["dan", "cleo", "dan"]);
});

it("the saved record is the one with the same id and kind, even when it was replaced", () => {
  const gone = { id: "a1", kind: "deletedByAdmin", at: 1 };
  const replaced = { id: "a1", kind: "deletedByAdmin", at: 2 };
  const saved = [{ id: "b2", kind: "deletedByAdmin", at: 3 }, replaced];
  expect(savedRecordFor(saved, gone)).toBe(replaced);
});

it("no saved record when the one looked for was removed, or only its kind changed", () => {
  const gone = { id: "a1", kind: "deletedByAdmin", at: 1 };
  expect(savedRecordFor([{ id: "b2", kind: "deletedByAdmin", at: 3 }], gone)).toBeUndefined();
  expect(savedRecordFor([{ id: "a1", kind: "deletedForEveryone", at: 4 }], gone)).toBeUndefined();
  expect(savedRecordFor([], gone)).toBeUndefined();
});
