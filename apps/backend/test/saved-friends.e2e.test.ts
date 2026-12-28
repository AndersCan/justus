import nodeFs from "node:fs";
import path from "node:path";
import { expect, test, vi } from "vite-plus/test";
import { createFriendsStore } from "../src/friends-store.ts";
import type { Files } from "../src/ports/files.ts";
import { makeTmpDir } from "./tmp-dirs.ts";

test("friends.json that was cut short keeps every friend, and the next change keeps the damaged file", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const dir = makeTmpDir("justus-friends-");
  const open = () => createFriendsStore({ dir, files: nodeFs as unknown as Files, paths: path });
  const people = ["a", "b", "c"].map((digit) => digit.repeat(64));
  for (const identity of people) await open().add(identity, "Ada");
  const file = path.join(dir, "friends.json");
  nodeFs.truncateSync(file, nodeFs.statSync(file).size - 4);
  const cut = nodeFs.readFileSync(file, "utf8");
  const store = open();
  await store.add("d".repeat(64), "Ben");
  expect(store.damage()).toBe("restored");
  expect(
    open()
      .list()[1]
      ?.map(({ identity }) => identity),
  ).toEqual([...people, "d".repeat(64)]);
  const aside = nodeFs.readdirSync(dir).filter((name) => name.includes(".damaged-"));
  expect(aside.map((name) => nodeFs.readFileSync(path.join(dir, name), "utf8"))).toEqual([cut]);
});
