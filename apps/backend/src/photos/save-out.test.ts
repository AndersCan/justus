import { createHash } from "node:crypto";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files.ts";
import { pumpStream, type PumpWriter } from "../pump.ts";
import { saveShare } from "./save-out.ts";
import { createShareBatches, type ShareBatches } from "./share-batches.ts";

const SHARED = "/cache/shared-out";
const DOWNLOADS = "/home/ada/Downloads";
const [BEACH, LAKE] = ["justus-beach.heic", "justus-lake.jpg"];

let files: FakeFiles;
let batches: ShareBatches;
/** Runs before each file is written. */
let beforeWrite: (to: string) => void;

beforeEach(() => {
  files = createFakeFiles();
  files.mkdirSync(join(SHARED, "one"), { recursive: true });
  files.mkdirSync(DOWNLOADS, { recursive: true });
  files.writeFileSync(join(SHARED, "one", BEACH), "beach");
  files.writeFileSync(join(SHARED, "one", LAKE), "lake");
  beforeWrite = () => {};
  batches = createShareBatches({
    dir: SHARED,
    fs: files,
    path: { join },
    writeFile(source, to) {
      beforeWrite(to);
      const createWriter = () => files.createWriteStream(to) as unknown as PumpWriter;
      return pumpStream(source, { createWriter });
    },
  });
});

interface SaveOptions {
  batch?: string;
  hasRoom?: () => boolean;
}

function save(names: unknown, options: SaveOptions = {}) {
  const { batch = "one", hasRoom = () => true } = options;
  return batches.run(batch, (run) =>
    saveShare(names, {
      batch,
      dir: SHARED,
      to: DOWNLOADS,
      run,
      hasRoom,
      hashFile: async (path) => createHash("sha256").update(files.readFileSync(path)).digest("hex"),
      fs: files,
      path: { join },
    }),
  );
}

function inDownloads(): string[] {
  return files.readdirSync(DOWNLOADS).map(String).toSorted();
}

it("moves all the files, and gives a name that is taken a number", async () => {
  files.writeFileSync(join(DOWNLOADS, LAKE), "mine");
  expect(await save([BEACH, LAKE])).toEqual({ kind: "saved", saved: 2, folder: DOWNLOADS });
  expect(inDownloads()).toEqual([BEACH, "justus-lake (2).jpg", LAKE]);
  expect(String(files.readFileSync(join(DOWNLOADS, LAKE)))).toBe("mine");
  expect(String(files.readFileSync(join(DOWNLOADS, "justus-lake (2).jpg")))).toBe("lake");
  expect(files.readdirSync(join(SHARED, "one"))).toEqual([]);
});

it("has a photo that is saved twice there once", async () => {
  files.writeFileSync(join(DOWNLOADS, LAKE), "lake");
  expect(await save([LAKE])).toMatchObject({ kind: "saved", saved: 1 });
  expect(inDownloads()).toEqual([LAKE]);
});

it.each([
  { names: ["../one/justus-lake.jpg"] },
  { names: ["justus-../lake.jpg"] },
  { names: ["/etc/passwd"] },
  { names: ["justus-lake.jpg.part"] },
  { names: ["justus-lake"] },
  { names: [LAKE, LAKE] },
  { names: [LAKE, 5] },
  { names: [] },
  { names: LAKE },
  { names: [LAKE], batch: ".." },
  { names: [LAKE], batch: "one/../one" },
])("refuses $names of $batch", async ({ names, batch }) => {
  expect(await save(names, { batch })).toEqual({ kind: "bad-request" });
  expect(inDownloads()).toEqual([]);
});

it("saves none when one is gone or there is no room", async () => {
  expect(await save([LAKE, "justus-gone.jpg"])).toEqual({ kind: "not-found" });
  expect(await save([LAKE], { hasRoom: () => false })).toEqual({ kind: "no-room" });
  expect(inDownloads()).toEqual([]);
});

it("saves none when one cannot be written, and the share can be saved again", async () => {
  beforeWrite = (to) => {
    if (to.includes("lake")) throw Object.assign(new Error("full"), { code: "ENOSPC" });
  };
  expect(await save([BEACH, LAKE])).toEqual({ kind: "no-room" });
  expect(inDownloads()).toEqual([]);
  beforeWrite = () => {};
  expect(await save([BEACH, LAKE])).toMatchObject({ kind: "saved", saved: 2 });
});

it("takes back what has its name already when a later one gets none", async () => {
  const { renameSync } = files;
  vi.spyOn(files, "renameSync").mockImplementation((from, to) => {
    if (String(to).includes("lake")) throw new Error("no");
    renameSync(from, to);
  });
  expect(await save([BEACH, LAKE])).toEqual({ kind: "failed", reason: "no" });
  expect(inDownloads()).toEqual([]);
});

it("leaves nothing when the share is cancelled meanwhile", async () => {
  beforeWrite = (to) => {
    if (to.includes("lake")) batches.cancel("one");
  };
  expect(await save([BEACH, LAKE])).toEqual({ kind: "cancelled" });
  await vi.waitFor(() => expect(inDownloads()).toEqual([]));
  expect(files.existsSync(join(SHARED, "one"))).toBe(false);
});
