import { describe, expect, test } from "vite-plus/test";
import { startWork, type WorkDeps } from "./work.ts";

function makeDeps(traces: string[] = ["aaaaaa"]) {
  const calls: { event: string; fields?: Record<string, unknown> }[] = [];
  const newTraceCalls = { count: 0 };
  const deps: WorkDeps = {
    log: (event, fields) => {
      calls.push({ event, fields });
    },
    newTrace: () => {
      newTraceCalls.count += 1;
      return traces.shift() ?? "zzzzzz";
    },
  };
  return { deps, calls, newTraceCalls };
}

describe("startWork", () => {
  test("keeps the name as given and takes one trace from newTrace", () => {
    const { deps, newTraceCalls } = makeDeps(["abc123"]);
    const work = startWork("connect.try", deps);
    expect({ name: work.name, trace: work.trace }).toEqual({
      name: "connect.try",
      trace: "abc123",
    });
    work.log("connect.attempt", { peer: "p1" });
    work.log("connect.open");
    expect(newTraceCalls.count).toBe(1);
  });

  test("log with fields calls deps.log once with the same event and fields plus trace", () => {
    const { deps, calls } = makeDeps(["abc123"]);
    const work = startWork("connect.try", deps);
    work.log("connect.error", { peer: "p1", ms: 5 });
    expect(calls).toEqual([
      { event: "connect.error", fields: { peer: "p1", ms: 5, trace: "abc123" } },
    ]);
  });

  test("log without fields passes fields with only trace", () => {
    const { deps, calls } = makeDeps(["abc123"]);
    const work = startWork("connect.try", deps);
    work.log("connect.open");
    expect(calls).toEqual([{ event: "connect.open", fields: { trace: "abc123" } }]);
  });

  test("a trace already in the fields is replaced by this work's trace", () => {
    const { deps, calls } = makeDeps(["abc123"]);
    const work = startWork("connect.try", deps);
    work.log("conn.open", { conn: 1, trace: "old999" });
    expect(calls).toEqual([{ event: "conn.open", fields: { conn: 1, trace: "abc123" } }]);
  });

  test("the caller's fields object is never changed", () => {
    const { deps } = makeDeps(["abc123"]);
    const work = startWork("connect.try", deps);
    const fields = { peer: "p1", trace: "old999" };
    work.log("connect.error", fields);
    expect(fields).toEqual({ peer: "p1", trace: "old999" });
  });
});
