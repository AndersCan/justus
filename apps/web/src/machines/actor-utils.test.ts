import { describe, expect, test, vi } from "vite-plus/test";
import {
  askBackend,
  codeOf,
  fatalErrorOf,
  onStateChange,
  type Reply,
  runInvoke,
  stateNameOf,
} from "./actor-utils";

/** Minimal `Snapshot`-shaped object — the imported type is erased at runtime. */
function snapshot(path: string[], error?: unknown): any {
  return { path, error };
}

describe("stateNameOf", () => {
  const states = ["idle", "ok", "error"] as const;
  const toName = stateNameOf(states);

  test("maps a known state path to its name", () => {
    expect(toName(snapshot(["ok"]))).toBe("ok");
    expect(toName(snapshot(["idle"]))).toBe("idle");
  });

  test("normalises unknown paths to __error", () => {
    expect(toName(snapshot(["frobnicate"]))).toBe("__error");
    expect(toName(snapshot([]))).toBe("__error");
  });
});

describe("fatalErrorOf", () => {
  test("returns null when the machine is alive", () => {
    expect(fatalErrorOf(snapshot(["ok"]))).toBeNull();
  });

  test("surfaces mantaq's __error as a fatal message", () => {
    const fatal = fatalErrorOf(
      snapshot(["__error"], { error: new Error("boom"), reason: "throw" }),
    );
    expect(fatal).not.toBeNull();
    expect(fatal!.message).toContain("boom");
    expect(fatal!.message).toContain("throw");
  });

  test("stringifies non-Error fatal causes", () => {
    const fatal = fatalErrorOf(snapshot(["__error"], { error: "nope", reason: "reject" }));
    expect(fatal!.message).toContain("nope");
  });
});

describe("runInvoke", () => {
  const live = { aborted: false } as AbortSignal;

  test("delivers the result on success tuple [null, result]", async () => {
    const onSuccess = vi.fn();
    const onFailure = vi.fn();
    await runInvoke(live, async () => [null, { ok: true }], onSuccess, onFailure);
    expect(onSuccess).toHaveBeenCalledWith({ ok: true });
    expect(onFailure).not.toHaveBeenCalled();
  });

  test("routes a non-null error tuple to failure", async () => {
    const onSuccess = vi.fn();
    const onFailure = vi.fn();
    await runInvoke(live, async () => [new Error("denied"), null], onSuccess, onFailure);
    expect(onFailure).toHaveBeenCalledWith("denied");
    expect(onSuccess).not.toHaveBeenCalled();
  });

  test("stringifies non-Error error tuples", async () => {
    const onFailure = vi.fn();
    await runInvoke(live, async () => ["bad", null], vi.fn(), onFailure);
    // The Either error is normally an object; a bare string falls back to the
    // generic message rather than being interpolated.
    expect(onFailure).toHaveBeenCalledWith("unknown error");
  });

  test("models a thrown work as a failure (not an unhandled rejection)", async () => {
    const onFailure = vi.fn();
    await runInvoke(
      live,
      async () => {
        throw new Error("network down");
      },
      vi.fn(),
      onFailure,
    );
    expect(onFailure).toHaveBeenCalledWith("network down");
  });

  test("ignores the outcome when the signal is already aborted", async () => {
    const aborted = { aborted: true } as AbortSignal;
    const onSuccess = vi.fn();
    const onFailure = vi.fn();
    await runInvoke(aborted, async () => [null, { ok: true }], onSuccess, onFailure);
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();
  });
});

test.each([
  ["a code", { code: "justus.photos/not-found" }, "justus.photos/not-found"],
  ["a code that is no text", { code: 404 }, ""],
  ["no code", new Error("boom"), ""],
  ["no error", null, ""],
])("codeOf reads %s", (_name, error, code) => {
  expect(codeOf(error)).toBe(code);
});

describe("askBackend", () => {
  /** Asks once and records what the machine would hear. */
  function setup(ask: () => Promise<Reply<number>>) {
    const left = new AbortController();
    const heard: string[] = [];
    function emit(event: string) {
      heard.push(event);
    }
    const running = askBackend(
      { signal: left.signal, emit },
      {
        ask,
        done: (result) => (result === 0 ? undefined : `done ${result}`),
        failed: ({ message, code }) =>
          message === "say nothing" ? undefined : `failed ${message} (${code})`,
      },
    );
    return { left, heard, running };
  }

  const denied = Object.assign(new Error("denied"), { code: "justus.photos/denied" });
  const three: Reply<number> = [null, 3];
  const refused: Reply<number> = [denied, null];

  test.each<[string, () => Promise<Reply<number>>, string]>([
    ["a result is done", () => Promise.resolve(three), "done 3"],
    [
      "an error reply fails with its code",
      () => Promise.resolve(refused),
      "failed denied (justus.photos/denied)",
    ],
    [
      "an error reply without a code",
      () => Promise.resolve([{ message: "no" }, null]),
      "failed no ()",
    ],
    [
      "a rejection fails with its code",
      () => Promise.reject(denied),
      "failed denied (justus.photos/denied)",
    ],
    ["a rejection that is no Error", () => Promise.reject("gone"), "failed gone ()"],
  ])("%s", async (_name, ask, expected) => {
    const { heard, running } = setup(ask);
    await running;
    expect(heard).toEqual([expected]);
  });

  test.each<[string, Reply<number>]>([
    ["done", [undefined, 0]],
    ["failed", [{ message: "say nothing" }, null]],
  ])("%s without an event says nothing", async (_name, reply) => {
    const { heard, running } = setup(() => Promise.resolve(reply));
    await running;
    expect(heard).toEqual([]);
  });

  test.each<[string, () => Promise<Reply<number>>]>([
    ["a result", () => Promise.resolve(three)],
    ["an error reply", () => Promise.resolve(refused)],
    ["a rejection", () => Promise.reject(denied)],
  ])("%s after the state was left says nothing", async (_name, ask) => {
    const { left, heard, running } = setup(ask);
    left.abort();
    await running;
    expect(heard).toEqual([]);
  });

  test("leaving the state after the answer takes nothing back", async () => {
    const { left, heard, running } = setup(() => Promise.resolve(three));
    await running;
    left.abort();
    expect(heard).toEqual(["done 3"]);
  });

  test("a throw while reading the result is not a failed call", async () => {
    const heard: string[] = [];
    function emit(event: string) {
      heard.push(event);
    }
    const running = askBackend(
      { signal: new AbortController().signal, emit },
      {
        ask: () => Promise.resolve(three),
        done: (): string => {
          throw new Error("bug");
        },
        failed: () => "failed",
      },
    );
    await expect(running).rejects.toThrow("bug");
    expect(heard).toEqual([]);
  });
});

describe("onStateChange", () => {
  function fake(initial: string[]) {
    let current = snapshot(initial);
    const listeners: ((s: any) => void)[] = [];
    return {
      snapshot: () => current,
      on: (_e: "change", o: { fn: (s: any) => void }) => {
        listeners.push(o.fn);
        return () => listeners.splice(listeners.indexOf(o.fn), 1);
      },
      emit: (path: string[], error?: unknown) => {
        current = snapshot(path, error);
        for (const l of listeners.slice()) l(current);
      },
      listeners,
    };
  }
  const states = ["idle", "ok", "error"] as const;

  test("fires on a name change with next and prev, not on subscribe", () => {
    const actor = fake(["idle"]);
    const fn = vi.fn();
    onStateChange(actor, states, fn);
    expect(fn).not.toHaveBeenCalled();
    actor.emit(["ok"]);
    expect(fn).toHaveBeenCalledWith("ok", "idle");
  });

  test("does not fire when only the context changed", () => {
    const actor = fake(["ok"]);
    const fn = vi.fn();
    onStateChange(actor, states, fn);
    actor.emit(["ok"]);
    actor.emit(["ok"]);
    expect(fn).not.toHaveBeenCalled();
  });

  test("a dying actor reports error", () => {
    const actor = fake(["ok"]);
    const fn = vi.fn();
    onStateChange(actor, states, fn);
    actor.emit(["__error"], { error: new Error("boom"), reason: "throw" });
    expect(fn).toHaveBeenCalledWith("__error", "ok");
  });

  test("the returned function unsubscribes", () => {
    const actor = fake(["idle"]);
    const fn = vi.fn();
    const off = onStateChange(actor, states, fn);
    off();
    actor.emit(["ok"]);
    expect(fn).not.toHaveBeenCalled();
  });
});
