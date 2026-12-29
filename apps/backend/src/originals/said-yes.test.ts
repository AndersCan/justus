import { type Clock, VirtualClock } from "@mantaq/core";
import { expect, test } from "vite-plus/test";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files.ts";
import { createSaidYes, YES_COUNTS_MS } from "./said-yes.ts";

const FILE = "/data/said-yes.json";
const beach = { folderId: "trip", id: "beach" };
const cabin = { folderId: "trip", id: "cabin" };

/** The app starts with what is on the disk. */
function start(files: FakeFiles) {
  const clock = VirtualClock();
  return { clock, said: createSaidYes({ fs: files, file: FILE, clock, log: () => {} }) };
}

test("a yes counts for 10 minutes, and a later one for the same photo from then on", () => {
  const files = createFakeFiles();
  const { said, clock } = start(files);
  said.add([beach, cabin]);
  clock.advance(YES_COUNTS_MS / 2);
  said.add([beach]);
  clock.advance(YES_COUNTS_MS / 2);
  expect([said.has(beach), said.has(cabin)]).toEqual([true, false]);
  clock.advance(YES_COUNTS_MS / 2);
  expect(said.has(beach)).toBe(false);
  expect(JSON.parse(String(files.readFileSync(FILE, "utf8")))).toEqual({ version: 1, albums: {} });
});

test("after a start of the app it counts for 10 minutes more, whatever the clock says", () => {
  const files = createFakeFiles();
  start(files).said.add([beach]);
  const { said, clock } = start(files);
  clock.advance(YES_COUNTS_MS - 1);
  expect([said.has(beach), said.has(cabin)]).toEqual([true, false]);
  clock.advance(1);
  expect(said.has(beach)).toBe(false);
  expect(start(files).said.has(beach)).toBe(false);
});

test("a yes that cannot be saved is refused, and the earlier ones still count", () => {
  const files = createFakeFiles();
  const { said } = start(files);
  said.add([beach]);
  files.renameSync = () => {
    throw new Error("no space left");
  };
  expect(() => said.add([cabin])).toThrow("no space left");
  expect([said.has(beach), said.has(cabin)]).toEqual([true, false]);
});

test.each([
  ["not JSON", '{"version":1,"alb'],
  ["a newer version", '{"version":2,"albums":{}}'],
  ["no albums", '{"version":1}'],
  ["an id that is no text", '{"version":1,"albums":{"trip":[1]}}'],
])("a damaged file may have named any photo, for 10 minutes: %s", (_name, content) => {
  const files = createFakeFiles();
  files.mkdirSync("/data", { recursive: true });
  files.writeFileSync(FILE, content);
  const { said, clock } = start(files);
  expect(said.isUnknown()).toBe(true);
  clock.advance(YES_COUNTS_MS);
  expect(said.isUnknown()).toBe(false);
  expect(start(files).said.isUnknown()).toBe(false);
});

test("a yes said 1,000 times leaves one timer and one write, and ends once", () => {
  const files = createFakeFiles();
  const clock = VirtualClock();
  const timers = new Set<number>();
  let writes = 0;
  const { renameSync } = files;
  files.renameSync = (from, to) => {
    writes += 1;
    renameSync(from, to);
  };
  const counted: Clock = {
    now: () => clock.now(),
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    setTimeout(ms, { cb }) {
      const timer = clock.setTimeout(ms, {
        cb() {
          timers.delete(timer);
          cb();
        },
      });
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      timers.delete(timer);
      clock.clearTimeout(timer);
    },
  };
  const said = createSaidYes({ fs: files, file: FILE, clock: counted, log: () => {} });
  for (let n = 0; n < 1_000; n++) said.add([beach, cabin]);
  const during = [timers.size, writes];
  clock.advance(YES_COUNTS_MS);
  expect([during, timers.size, writes, said.has(beach)]).toEqual([[1, 1], 0, 2, false]);
});
