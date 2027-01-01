import { beforeEach, expect, test, vi } from "vite-plus/test";
import { idIn } from "./device-ids-machine";

const MAC = "0c".repeat(32);
const PHONE = "0a".repeat(32);

type Answer = [unknown, { words?: { theirs: string; yours: string } } | undefined];

/** What the backend answers next, before it answers as it should. */
const backend = vi.hoisted(() => ({
  first: [] as (() => Promise<unknown>)[],
  asked: [] as string[],
}));

vi.mock("../../gateway", () => ({
  gateway: {
    friends: {
      words(identity: string): Promise<unknown> {
        backend.asked.push(identity);
        const next = backend.first.shift();
        if (next !== undefined) return next();
        const words = { theirs: `id of ${identity.slice(0, 2)}`, yours: "own words" };
        return Promise.resolve<Answer>([undefined, { words }]);
      },
    },
  },
}));

async function load() {
  vi.resetModules();
  const { deviceIdsActor, readId } = await import("./device-ids");
  function idOf(identity: string): string | undefined {
    return idIn(deviceIdsActor.snapshot().context, { identity });
  }
  return { readId, idOf };
}

beforeEach(() => {
  backend.first = [];
  backend.asked = [];
});

test("each device keeps its own ID, and is asked about once", async () => {
  const { readId, idOf } = await load();
  await Promise.all([readId(MAC), readId(MAC.toUpperCase()), readId(PHONE)]);
  await readId(MAC);
  expect([idOf(MAC), idOf(MAC.toUpperCase()), idOf(PHONE)]).toEqual([
    "id of 0c",
    "id of 0c",
    "id of 0a",
  ]);
  expect(backend.asked).toEqual([MAC, PHONE]);
});

test("without an answer there is no ID, and the backend is asked again", async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { readId, idOf } = await load();
  backend.first = [
    () => Promise.reject(new Error("timed out")),
    () => Promise.resolve([new Error("refused"), undefined]),
    () => Promise.resolve([undefined, {}]),
    () => Promise.resolve([undefined, { words: { theirs: "", yours: "" } }]),
  ];
  const reading = readId(MAC);
  await vi.advanceTimersByTimeAsync(3_500);
  expect(idOf(MAC)).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1_000);
  await reading;
  expect(idOf(MAC)).toBe("id of 0c");
  expect(backend.asked).toHaveLength(5);
  vi.useRealTimers();
});
