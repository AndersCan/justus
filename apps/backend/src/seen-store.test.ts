import path from "node:path";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import type { SeenRecord } from "@justus/core";
import { createFakeFiles, type FakeFiles } from "../test/fakes/fake-files";
import type { Paths } from "./ports/files";
import { createSeenStore, SEEN_NEWER_VERSION } from "./seen-store";

const paths: Paths = path;

let files: FakeFiles;
let dir = "";
beforeEach(() => {
  files = createFakeFiles();
  dir = files.mkdtempSync(path.join("/", "seen-"));
});

function open() {
  return createSeenStore({ dir, files, paths });
}
const file = () => path.join(dir, "seen.json");
const record: SeenRecord = { version: 1, lastAlbum: "a1", known: { a1: ["p1", "p2"] } };

describe("seen store", () => {
  test("a missing file reads as an empty record", () => {
    expect(open().read()).toEqual([null, { version: 1, known: {} }]);
  });

  test("a written record is read back by a new store", async () => {
    expect(await open().write(record)).toEqual([null, {}]);
    expect(open().read()).toEqual([null, record]);
  });

  test("a write is what the same store reads next, without a restart", async () => {
    const store = open();
    await store.write({ version: 1, known: {} });
    await store.write(record);
    expect(store.read()).toEqual([null, record]);
  });

  test("a non-JSON file reads as empty and is replaced on write", async () => {
    files.writeFileSync(file(), "not json {");
    const store = open();
    expect(store.read()).toEqual([null, { version: 1, known: {} }]);
    await store.write(record);
    expect(JSON.parse(files.readFileSync(file(), "utf8"))).toEqual(record);
  });

  test("a damaged file reads as the last good copy, and stays beside the new one", async () => {
    await open().write(record);
    files.writeFileSync(file(), "{");
    const store = open();
    expect(store.read()).toEqual([null, record]);
    await store.write({ ...record, lastAlbum: "a2" });
    const aside = files
      .readdirSync(dir)
      .map(String)
      .filter((name) => name.includes(".damaged-"));
    expect(aside.map((name) => files.readFileSync(path.join(dir, name), "utf8"))).toEqual(["{"]);
  });

  test("a file of the wrong shape reads as empty", () => {
    files.writeFileSync(file(), JSON.stringify({ version: 1, known: 4 }));
    expect(open().read()).toEqual([null, { version: 1, known: {} }]);
  });

  test("a newer version errors on read and write, and the file stays as it was", async () => {
    files.writeFileSync(file(), '{"version":2,"x":1}');
    const store = open();
    expect(store.read()[0]?.code).toBe(SEEN_NEWER_VERSION);
    expect((await store.write(record))[0]?.code).toBe(SEEN_NEWER_VERSION);
    expect(files.readFileSync(file(), "utf8")).toBe('{"version":2,"x":1}');
  });

  test("a seen.json that cannot be read (a directory) reads as empty", () => {
    files.mkdirSync(file());
    expect(open().read()).toEqual([null, { version: 1, known: {} }]);
  });

  test("the first write makes a storage dir that does not exist yet", async () => {
    const nested = path.join(dir, "not-yet");
    const store = createSeenStore({ dir: nested, files, paths });
    expect(await store.write(record)).toEqual([null, {}]);
    expect(JSON.parse(files.readFileSync(path.join(nested, "seen.json"), "utf8"))).toEqual(record);
  });
});
