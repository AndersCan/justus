import { EventEmitter } from "node:events";
import { expect, test } from "vite-plus/test";
import { isAppEnded, logUncaught, uncaughtLine } from "./uncaught-log.ts";

const LINK = "justus://join/#i=aaaaaaaaaaaaaaaa&n=Garden";

function failure(message: string): Error {
  return Object.assign(new TypeError(message), { code: "EMFILE" });
}

test("the line has the kind of error, its code and its place, and no word of its message", () => {
  const line = uncaughtLine(
    "uncaughtException",
    failure(`open ${LINK}\n    at Kari (beach.jpg:1:2)`),
  );
  expect(line).toMatch(
    /^\[justus\] the app ended: uncaughtException TypeError EMFILE at failure uncaught-log\.test\.ts:\d+:\d+/,
  );
  expect(line).not.toMatch(/Garden|aaaa|Kari|beach|\n|\//);
});

test.each([
  [LINK, "/photos/beach.jpg"],
  ["Kari", "IMG_1234"],
])("a name or code that is no kind of error is left out: %s, %s", (name, code) => {
  const error = Object.assign(new Error("x"), { name, code });
  expect(uncaughtLine("uncaughtException", error)).toMatch(/uncaughtException at /);
});

test("a photo's file in the stack is left out, also when the message changed after", () => {
  const error = new Error("open\n    at Kari (/photos/beach.jpg:1:2)");
  error.message = "changed";
  const line = uncaughtLine("uncaughtException", error);
  expect(line).toMatch(/uncaught-log\.test\.ts:\d+:\d+/);
  expect(line).not.toMatch(/Kari|beach/);
});

test("a thrown text is not repeated", () => {
  expect(uncaughtLine("unhandledRejection", LINK)).toBe(
    "[justus] the app went on after: unhandledRejection string",
  );
});

test.each(["name", "code", "stack", "message"])(
  "an error whose %s cannot be read is still logged, and the listener does not throw another",
  (field) => {
    const runtime = new EventEmitter();
    const lines: string[] = [];
    logUncaught(runtime, (line) => lines.push(line));
    const error = Object.defineProperty(new Error("x"), field, {
      get() {
        throw new Error("no");
      },
    });
    expect(() => runtime.emit("unhandledRejection", error)).not.toThrow();
    let raised: unknown;
    try {
      runtime.emit("uncaughtException", error);
    } catch (thrown: unknown) {
      raised = thrown;
    }
    expect(raised === error).toBe(true);
    expect(lines).toEqual([
      "[justus] the app went on after: unhandledRejection unreadable",
      "[justus] the app ended: uncaughtException unreadable",
    ]);
  },
);

test("a thrown error goes on when its line cannot be written, and is logged once", () => {
  const runtime = new EventEmitter();
  let writes = 0;
  logUncaught(runtime, () => {
    writes += 1;
    throw new Error("no space");
  });
  const error = failure("x");
  expect(() => runtime.emit("uncaughtException", error)).toThrow(error);
  expect(writes).toBe(1);
  expect(runtime.listenerCount("uncaughtException")).toBe(0);
});

test("a rejection is logged and not raised again, and is not taken for the end of the app", () => {
  const runtime = new EventEmitter();
  const lines: string[] = [];
  logUncaught(runtime, (line) => lines.push(line));
  runtime.emit("unhandledRejection", failure("x"));
  const error = failure("x");
  expect(() => runtime.emit("uncaughtException", error)).toThrow(error);
  expect(lines.map((message) => isAppEnded({ source: "backend", message }))).toEqual([false, true]);
});

test("many rejections leave a few lines: the same one once, and at most 20", () => {
  const runtime = new EventEmitter();
  const lines: string[] = [];
  logUncaught(runtime, (line) => lines.push(line));
  const same = failure("x");
  for (let i = 0; i < 100; i++) runtime.emit("unhandledRejection", same);
  expect(lines).toHaveLength(1);
  for (const letter of "ABCDEFGHIJKLMNOPQRSTUVWXYZ") {
    runtime.emit("unhandledRejection", Object.assign(new Error("x"), { code: `E${letter}` }));
  }
  expect(lines).toHaveLength(20);
});
