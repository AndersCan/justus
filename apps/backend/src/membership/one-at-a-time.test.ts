import { describe, it, expect } from "vite-plus/test";
import { oneAtATime } from "./one-at-a-time";

function deferred() {
  let done = () => {};
  const promise = new Promise<void>((r) => (done = r));
  return { promise, done };
}

describe("oneAtATime", () => {
  it("starts the second run for a key only after the first resolves", async () => {
    const run = oneAtATime();
    const log: string[] = [];
    const first = deferred();
    const a = run("k", async () => {
      log.push("a start");
      await first.promise;
      log.push("a end");
    });
    const b = run("k", async () => {
      log.push("b start");
    });
    await Promise.resolve();
    expect(log).toEqual(["a start"]);
    first.done();
    await Promise.all([a, b]);
    expect(log).toEqual(["a start", "a end", "b start"]);
  });

  it("runs for different keys do not wait for each other", async () => {
    const run = oneAtATime();
    const log: string[] = [];
    const first = deferred();
    const a = run("album-1", async () => {
      log.push("1 start");
      await first.promise;
    });
    const b = run("album-2", () => {
      log.push("2 start");
      return Promise.resolve();
    });
    await b;
    expect(log).toEqual(["1 start", "2 start"]);
    first.done();
    await a;
  });

  it("lets the next run go after a rejection, and the caller sees it", async () => {
    const run = oneAtATime();
    const a = run("k", () => Promise.reject(new Error("boom")));
    const b = run("k", async () => "ok");
    await expect(a).rejects.toThrow("boom");
    expect(await b).toBe("ok");
  });

  it("turns a synchronous throw into a rejection", async () => {
    const run = oneAtATime();
    await expect(
      run("k", () => {
        throw new Error("sync");
      }),
    ).rejects.toThrow("sync");
    expect(await run("k", async () => 1)).toBe(1);
  });

  it("runs different keys at once", async () => {
    const run = oneAtATime();
    const first = deferred();
    let started = false;
    const a = run("a", () => first.promise);
    const b = run("b", async () => {
      started = true;
    });
    await b;
    expect(started).toBe(true);
    first.done();
    await a;
  });

  it("with a turn limit, a run that never ends lets the next one go, and only then", async () => {
    const run = oneAtATime({ turnMs: 40 });
    const stuck = deferred();
    const log: string[] = [];
    const a = run("k", async () => {
      await stuck.promise;
      log.push("a end");
    });
    const b = run("k", async () => {
      log.push("b start");
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(log).toEqual([]);
    await b;
    stuck.done();
    await a;
    expect(log).toEqual(["b start", "a end"]);
  });

  it("starts the turn limit when the run starts, not when it is asked for", async () => {
    const run = oneAtATime({ turnMs: 60 });
    const log: string[] = [];
    const work = (name: string) => async () => {
      log.push(`${name} start`);
      await new Promise((resolve) => setTimeout(resolve, 40));
      log.push(`${name} end`);
    };
    await Promise.all([run("k", work("a")), run("k", work("b")), run("k", work("c"))]);
    expect(log).toEqual(["a start", "a end", "b start", "b end", "c start", "c end"]);
  });

  it("says whether work stands in line behind the work that runs", async () => {
    const run = oneAtATime();
    const seen: boolean[] = [];
    const look = () => Promise.resolve(void seen.push(run.isWaitedFor("k")));
    const failing = run("k", async () => {
      await look();
      throw new Error("failed");
    }).catch(() => undefined);
    await Promise.all([failing, run("k", look)]);
    expect(seen).toEqual([true, false]);
    expect(run.isWaitedFor("k")).toBe(false);
  });

  it("does not count work that was given up while in line, and still counts the rest", async () => {
    const run = oneAtATime();
    const first = deferred();
    const cancel = deferred();
    const runs = [
      run("k", () => first.promise, cancel.promise),
      run("k", () => Promise.resolve(), cancel.promise),
    ];
    expect(run.isWaitedFor("k")).toBe(true);
    cancel.done();
    await cancel.promise;
    expect(run.isWaitedFor("k")).toBe(false);
    runs.push(run("k", () => Promise.resolve()));
    expect(run.isWaitedFor("k")).toBe(true);
    first.done();
    await Promise.all(runs);
  });
});
