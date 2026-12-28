import { posix } from "node:path";
import { expect, test } from "vite-plus/test";
import { createFakeFiles } from "../test/fakes/fake-files.ts";
import { createKeptJsonFile } from "./kept-json-file";

test("a synced file is safe on the disk before it replaces the old one", () => {
  const files = createFakeFiles();
  const { fsyncSync, renameSync } = files;
  const steps: string[] = [];
  files.fsyncSync = (handle) => {
    steps.push("sync");
    fsyncSync(handle);
  };
  files.renameSync = (from, to) => {
    steps.push("rename");
    renameSync(from, to);
  };
  const kept = createKeptJsonFile({
    dir: "/data",
    name: "list.json",
    files,
    paths: posix as never,
    empty: "",
    fromJson: String,
    toJson: (value) => value,
    isSynced: true,
  });
  kept.save("beach");
  expect(steps).toEqual(["sync", "rename"]);
  expect(files.readFileSync("/data/list.json", "utf8")).toBe('"beach"');
});
