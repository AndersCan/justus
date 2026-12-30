import { expect, it } from "vite-plus/test";
import { keepConsole, MOST_KEPT_LINES } from "./kept-console.ts";

function consoleOf(printed: string[]) {
  function say(method: string) {
    return (...said: unknown[]): void => {
      const text = said.join(" ");
      printed.push(`${method}: ${text}`);
    };
  }
  return {
    debug: say("debug"),
    log: say("log"),
    info: say("info"),
    warn: say("warn"),
    error: say("error"),
  };
}

it("prints nothing until it is asked, and then each line once, in order and as it was said", () => {
  const printed: string[] = [];
  const told = consoleOf(printed);
  const kept = keepConsole(told);
  told.log("one", 1);
  told.error("two");
  expect(printed).toEqual([]);
  kept.print();
  kept.print();
  expect(printed).toEqual(["log: one 1", "error: two"]);
});

it("forgets the lines of a test that passed", () => {
  const printed: string[] = [];
  const told = consoleOf(printed);
  const kept = keepConsole(told);
  told.log("passed");
  kept.forget();
  told.log("failed");
  kept.print();
  expect(printed).toEqual(["log: failed"]);
});

it("keeps the last lines, and says how many are gone", () => {
  const printed: string[] = [];
  const told = consoleOf(printed);
  const kept = keepConsole(told);
  const all = 2 * MOST_KEPT_LINES + 5;
  for (let line = 0; line < all; line += 1) told.log(line);
  kept.print();
  expect(printed).toHaveLength(MOST_KEPT_LINES + 1);
  const gone = all - MOST_KEPT_LINES;
  const last = all - 1;
  expect(printed[0]).toBe(`log: (${gone} earlier lines are not shown)`);
  expect(printed.at(-1)).toBe(`log: ${last}`);
});
