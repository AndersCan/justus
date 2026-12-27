import { describe, expect, test } from "vite-plus/test";
import type { Photo, PickedMedia } from "@justus/core";
import {
  batchOf,
  isAdding,
  photoAddMachine,
  sourceName,
  type AddBatch,
  type AddSource,
  type AddVia,
  type PhotoAddPort,
} from "./photo-add-machine";

type Pair = [unknown, unknown];
type Outcome =
  | { kind: "value"; value: unknown }
  | { kind: "error"; error: Error }
  | { kind: "reject"; error: Error };

/** One call the machine made on the port, answered by hand. */
type Call = {
  kind: "add" | "upload";
  name: string;
  folderId?: string;
  path?: string;
  extras?: unknown;
  settled: boolean;
  finish: (outcome: Outcome) => void;
};

/** An output the machine emitted: PHOTO_ADDED or BATCH_ENDED. */
type Out = { type: string; payload: unknown };

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const MEMBER: Photo["member"] = { key: "m1", name: "Ada" };
const photo = (id: string, folderId = "f1"): Photo => ({
  id,
  folderId,
  name: `${id}.jpg`,
  url: `/photos/${id}`,
  mime: "image/jpeg",
  size: 1,
  addedAt: 0,
  member: MEMBER,
});
const ok = (id: string, folderId = "f1"): Outcome => ({
  kind: "value",
  value: photo(id, folderId),
});
const fail = (message: string): Outcome => ({ kind: "error", error: new Error(message) });

const pathSource = (
  name: string,
  extras: Partial<Omit<PickedMedia, "path" | "name">> = {},
): AddSource => ({ kind: "path", path: `/staged/${name}`, name, ...extras });
const fileSource = (name: string): AddSource => ({ kind: "file", file: new File(["x"], name) });

const endedBatch = (out: Out): AddBatch => (out.payload as { batch: AddBatch }).batch;

/** A machine with a port whose calls the test answers, one at a time. */
function harness() {
  const calls: Call[] = [];
  const outputs: Out[] = [];
  const held: Photo[] = [];
  let open = 0;
  let maxOpen = 0;
  let listener: (out: Out) => void = () => {};

  const start = (
    kind: "add" | "upload",
    name: string,
    folderId?: string,
    path?: string,
    extras?: unknown,
  ) =>
    new Promise<Pair>((resolve, reject) => {
      open += 1;
      maxOpen = Math.max(maxOpen, open);
      const call: Call = {
        kind,
        name,
        folderId,
        path,
        extras,
        settled: false,
        finish: (outcome) => {
          if (call.settled) throw new Error(`call ${name} answered twice`);
          call.settled = true;
          open -= 1;
          if (outcome.kind === "reject") reject(outcome.error);
          else if (outcome.kind === "error") resolve([outcome.error, null]);
          else resolve([null, outcome.value]);
        },
      };
      calls.push(call);
    });

  const port: PhotoAddPort = {
    addOriginal: () => Promise.reject(new Error("no Originals album here")),
    uploadOriginal: () => Promise.reject(new Error("no Originals album here")),
    upload: (file, folderId) =>
      start("upload", file.name, folderId) as ReturnType<PhotoAddPort["upload"]>,
    add: (path, name, folderId, extras) =>
      start("add", name ?? path, folderId, path, extras) as ReturnType<PhotoAddPort["add"]>,
  };

  const actor = photoAddMachine.create({ gateway: port, photosNow: () => [...held] });
  actor.on("output", {
    fn: (out: unknown) => {
      const o = out as Out;
      outputs.push(o);
      listener(o);
    },
  } as never);

  const send = (type: "ADD_MANY" | "STOP" | "RETRY_FAILED" | "DISMISS", payload: object) =>
    actor.send({ type, payload } as never);

  const openCall = () => calls.find((c) => !c.settled);

  /** Answers the first open call; false when none is open. */
  const answer = async (outcome: (c: Call) => Outcome): Promise<boolean> => {
    const c = openCall();
    if (!c) return false;
    c.finish(outcome(c));
    await tick();
    return true;
  };
  const settleNext = (outcome: Outcome) => answer(() => outcome);
  /** Answers every open call in order, each with a good photo, until none is open. */
  const finishAll = async (outcome: (c: Call) => Outcome = (c) => ok(c.name, c.folderId)) => {
    while (await answer(outcome)) {
      // keep answering
    }
  };

  return {
    held,
    calls: () => calls,
    names: () => calls.map((c) => c.name),
    open: openCall,
    maxOpen: () => maxOpen,
    send,
    answer,
    settleNext,
    finishAll,
    setListener: (fn: (out: Out) => void) => {
      listener = fn;
    },
    snapshot: () => actor.snapshot(),
    batch: (folderId?: string) => batchOf(actor.snapshot(), folderId),
    waitingNames: (folderId?: string) =>
      (batchOf(actor.snapshot(), folderId)?.waiting ?? []).map(sourceName),
    stateName: () => actor.snapshot().path[0],
    adding: () => isAdding(actor.snapshot()),
    ended: () => outputs.filter((o) => o.type === "BATCH_ENDED").map(endedBatch),
    added: () =>
      outputs
        .filter((o) => o.type === "PHOTO_ADDED")
        .map((o) => o.payload as { item: { id: string; folderId?: string }; photo?: Photo }),
  };
}

/** Seeded generator (mulberry32), so the property run is the same every time. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("photo add machine: order", () => {
  test("the last picked goes first, and a second pick for the same album joins behind it", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b"), pathSource("c")],
      folderId: "f1",
      via: "library",
    });
    expect(h.names()).toEqual(["c"]);
    h.send("ADD_MANY", { sources: [pathSource("d")], folderId: "f1", via: "shared" });
    expect(h.batch("f1")).toMatchObject({ total: 4, vias: ["library", "shared"] });
    await h.finishAll();
    expect(h.names()).toEqual(["c", "b", "a", "d"]);
    expect(h.maxOpen()).toBe(1);
    expect(h.ended()).toHaveLength(1);
    expect(h.ended()[0]).toMatchObject({
      total: 4,
      done: 4,
      added: 4,
      duplicates: 0,
      vias: ["library", "shared"],
    });
    expect(h.stateName()).toBe("noPhotosToAdd");
  });

  test("a pick for another album waits behind the running one, then runs", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("x")], folderId: "f1", via: "library" });
    h.send("ADD_MANY", { sources: [pathSource("y")], folderId: "f2", via: "library" });
    expect(h.batch("f2")).toMatchObject({ running: true, done: 0, total: 1 });
    expect(h.batch("f2")?.current).toBeUndefined();
    expect(h.names()).toEqual(["x"]);
    await h.finishAll();
    expect(h.names()).toEqual(["x", "y"]);
    expect(h.calls()[1]?.folderId).toBe("f2");
    expect(h.ended().map((b) => b.folderId)).toEqual(["f1", "f2"]);
    expect(h.maxOpen()).toBe(1);
  });

  test("a pick sent from inside a batchEnded listener is added", async () => {
    const h = harness();
    let sent = false;
    h.setListener((o) => {
      if (o.type === "BATCH_ENDED" && endedBatch(o).folderId === "f1" && !sent) {
        sent = true;
        h.send("ADD_MANY", { sources: [pathSource("z")], folderId: "f2", via: "camera" });
      }
    });
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    await h.finishAll();
    expect(h.names()).toEqual(["a", "z"]);
    expect(h.ended().map((b) => b.folderId)).toEqual(["f1", "f2"]);
    expect(h.ended()[1]).toMatchObject({ done: 1, added: 1 });
    expect(h.stateName()).toBe("noPhotosToAdd");
  });

  test("a pick sent in the same tick as the last answer is added", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    const last = h.open();
    if (!last) throw new Error("no call in flight");
    last.finish(ok("a"));
    h.send("ADD_MANY", { sources: [pathSource("b")], folderId: "f1", via: "shared" });
    await tick();
    await h.finishAll();
    expect(h.names()).toEqual(["a", "b"]);
    expect(h.ended()).toHaveLength(1);
    expect(h.ended()[0]).toMatchObject({ total: 2, done: 2, added: 2 });
    expect(h.stateName()).toBe("noPhotosToAdd");
  });
});

describe("photo add machine: stop", () => {
  test("stop with one in flight: it finishes, nothing more starts, batchEnded once with stopped", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b"), pathSource("c")],
      folderId: "f1",
      via: "library",
    });
    h.send("STOP", { folderId: "f1" });
    expect(h.batch("f1")).toMatchObject({ stopped: true, running: true, total: 1 });
    await h.finishAll();
    expect(h.names()).toEqual(["c"]);
    expect(h.ended()).toHaveLength(1);
    const b = h.ended()[0];
    expect(b).toMatchObject({ stopped: true, done: 1, total: 1, added: 1 });
    expect(b?.done).toBe(b?.total);
    expect(h.stateName()).toBe("noPhotosToAdd");
  });

  test("stop of an album waiting behind another ends at once; the other goes on", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("x")], folderId: "f1", via: "library" });
    h.send("ADD_MANY", { sources: [pathSource("y")], folderId: "f2", via: "library" });
    h.send("STOP", { folderId: "f2" });
    await tick();
    expect(h.ended()).toHaveLength(1);
    expect(h.ended()[0]).toMatchObject({ folderId: "f2", stopped: true, total: 0, done: 0 });
    await h.finishAll();
    expect(h.names()).toEqual(["x"]);
    expect(h.ended().map((b) => b.folderId)).toEqual(["f2", "f1"]);
    expect(h.ended()[1]).toMatchObject({ done: 1, total: 1, added: 1 });
  });

  test("a pick after stop, before the end, is added", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b")],
      folderId: "f1",
      via: "library",
    });
    h.send("STOP", { folderId: "f1" });
    h.send("ADD_MANY", { sources: [pathSource("z")], folderId: "f1", via: "shared" });
    await h.finishAll();
    expect(h.names()).toEqual(["b", "z"]);
    expect(h.ended()).toHaveLength(1);
    expect(h.ended()[0]).toMatchObject({ total: 2, done: 2, added: 2 });
  });
});

describe("photo add machine: failures and retry", () => {
  test("one failure does not stop the batch and keeps its message in picked order", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b"), pathSource("c")],
      folderId: "f1",
      via: "library",
    });
    await h.settleNext(fail("boom"));
    await h.settleNext(ok("b"));
    await h.settleNext(fail("nope"));
    expect(h.names()).toEqual(["c", "b", "a"]);
    const b = h.ended()[0];
    expect(b).toMatchObject({ done: 3, total: 3, added: 1 });
    expect(b?.failed.map((f) => [sourceName(f.source), f.message])).toEqual([
      ["a", "nope"],
      ["c", "boom"],
    ]);
  });

  test("retry re-adds only the failed, last picked first; with nothing failed it does nothing", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b"), pathSource("c")],
      folderId: "f1",
      via: "library",
    });
    await h.settleNext(fail("boom"));
    await h.settleNext(ok("b"));
    await h.settleNext(fail("nope"));
    h.send("RETRY_FAILED", { folderId: "f1" });
    await h.finishAll();
    expect(h.names().slice(3)).toEqual(["c", "a"]);
    expect(h.ended()).toHaveLength(2);
    expect(h.ended()[1]).toMatchObject({ total: 2, done: 2, added: 2, failed: [] });

    const before = h.batch("f1");
    h.send("RETRY_FAILED", { folderId: "f1" });
    await tick();
    expect(h.batch("f1")).toEqual(before);
    expect(h.names()).toHaveLength(5);
    expect(h.stateName()).toBe("noPhotosToAdd");
  });

  test("a retry of shared photos does not count as a share again", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "shared" });
    await h.settleNext(fail("boom"));
    h.send("RETRY_FAILED", { folderId: "f1" });
    await h.finishAll();
    expect(h.ended().map(({ vias }) => vias)).toEqual([["shared"], ["library"]]);
  });

  test("a rejected call is a failure, not a crash", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b")],
      folderId: "f1",
      via: "library",
    });
    await h.answer(() => ({ kind: "reject", error: new Error("net down") }));
    await h.settleNext(ok("a"));
    expect(h.ended()[0]).toMatchObject({ done: 2, added: 1 });
    expect(h.ended()[0]?.failed.map((f) => f.message)).toEqual(["net down"]);
    expect(h.stateName()).toBe("noPhotosToAdd");
  });

  test("an answer without an id is a failure", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    await h.settleNext({ kind: "value", value: {} });
    expect(h.ended()[0]).toMatchObject({ done: 1, added: 0 });
    expect(h.ended()[0]?.failed.map((f) => f.message)).toEqual(["add returned no photo"]);
  });
});

describe("photo add machine: dismiss", () => {
  test("dismiss is refused while running and closes a finished batch", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    h.send("DISMISS", { folderId: "f1" });
    expect(h.batch("f1")).toBeDefined();
    await h.finishAll();
    h.send("DISMISS", { folderId: "f1" });
    await tick();
    expect(h.batch("f1")).toBeUndefined();
  });

  test("dismiss from inside the batchEnded listener is fine", async () => {
    const h = harness();
    h.setListener((o) => {
      if (o.type === "BATCH_ENDED") h.send("DISMISS", { folderId: endedBatch(o).folderId });
    });
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    await h.finishAll();
    expect(h.ended()).toHaveLength(1);
    expect(h.batch("f1")).toBeUndefined();
    expect(h.stateName()).toBe("noPhotosToAdd");
  });
});

describe("photo add machine: duplicates", () => {
  test("a photo in the list before its add is a duplicate", async () => {
    const h = harness();
    h.held.push(photo("a"));
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    await h.finishAll();
    expect(h.ended()[0]).toMatchObject({ added: 0, duplicates: 1 });
  });

  test("a photo that appears in the list while its add runs is not a duplicate", async () => {
    const h = harness();
    h.send("ADD_MANY", { sources: [pathSource("a")], folderId: "f1", via: "library" });
    h.held.push(photo("a"));
    await h.finishAll();
    expect(h.ended()[0]).toMatchObject({ added: 1, duplicates: 0 });
  });

  test("the same photo twice in a batch counts one add and one duplicate", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("a")],
      folderId: "f1",
      via: "library",
    });
    await h.finishAll();
    expect(h.ended()[0]).toMatchObject({ total: 2, done: 2, added: 1, duplicates: 1 });
  });
});

describe("photo add machine: what the add carries", () => {
  test("a path add carries its photo and extras; a browser file carries neither", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a", { thumb: "t", original: "o", takenAt: "2026-12-26T10:00:00" })],
      folderId: "f1",
      via: "library",
    });
    const pathCall = h.open();
    expect(pathCall).toMatchObject({ kind: "add", path: "/staged/a", folderId: "f1" });
    expect(pathCall?.extras).toEqual({ thumb: "t", original: "o", takenAt: "2026-12-26T10:00:00" });
    await h.settleNext(ok("a"));
    expect(h.added()[0]).toEqual({ item: { id: "a", folderId: "f1" }, photo: photo("a") });

    h.send("ADD_MANY", { sources: [pathSource("c")], folderId: "f1", via: "library" });
    expect(h.open()?.extras).toEqual({});
    await h.finishAll();

    h.send("ADD_MANY", { sources: [fileSource("b.jpg")], folderId: "f1", via: "camera" });
    expect(h.open()).toMatchObject({ kind: "upload", name: "b.jpg", folderId: "f1" });
    await h.settleNext({ kind: "value", value: { id: "b" } });
    const last = h.added().at(-1);
    expect(last?.item).toEqual({ id: "b", folderId: "f1" });
    expect(last?.photo).toBeUndefined();
  });
});

describe("photo add machine: batchEnded", () => {
  test("batchEnded fires exactly once per batch", async () => {
    const h = harness();
    h.send("ADD_MANY", {
      sources: [pathSource("a"), pathSource("b")],
      folderId: "f1",
      via: "library",
    });
    h.send("ADD_MANY", { sources: [pathSource("c")], folderId: "f1", via: "shared" });
    h.send("ADD_MANY", { sources: [pathSource("d")], folderId: "f2", via: "library" });
    await h.finishAll();
    expect(h.ended().map((b) => b.folderId)).toEqual(["f1", "f2"]);
    expect(h.ended()[0]).toMatchObject({ total: 3, done: 3 });

    h.send("ADD_MANY", { sources: [pathSource("e")], folderId: "f1", via: "library" });
    await h.finishAll();
    expect(h.ended().map((b) => b.folderId)).toEqual(["f1", "f2", "f1"]);
    expect(h.ended().filter((b) => b.folderId === "f1")).toHaveLength(2);
  });
});

describe("photo add machine: property", () => {
  test("random adds, stops, answers and failures keep the invariants (seed 20261226, 200 runs)", async () => {
    const rand = prng(20261226);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
    const albums = ["f1", "f2"] as const;
    const vias: AddVia[] = ["library", "camera", "shared"];
    const outcomeFor = (roll: number, c: Call): Outcome => {
      if (roll < 0.6)
        return c.kind === "upload"
          ? { kind: "value", value: { id: c.name } }
          : ok(c.name, c.folderId);
      if (roll < 0.8) return fail("boom");
      if (roll < 0.9) return { kind: "reject", error: new Error("net") };
      return { kind: "value", value: {} };
    };

    for (let run = 0; run < 200; run++) {
      const h = harness();
      const picked: string[] = [];
      const dropped = new Set<string>();
      let seq = 0;
      const steps = 5 + Math.floor(rand() * 30);
      for (let s = 0; s < steps; s++) {
        const roll = rand();
        const folderId = pick(albums);
        if (roll < 0.35) {
          const sources: AddSource[] = [];
          const n = 1 + Math.floor(rand() * 3);
          for (let i = 0; i < n; i++) {
            const name = `p${seq++}`;
            const source = rand() < 0.5 ? pathSource(name) : fileSource(`${name}.jpg`);
            picked.push(sourceName(source));
            sources.push(source);
          }
          h.send("ADD_MANY", { sources, folderId, via: pick(vias) });
        } else if (roll < 0.45) {
          for (const name of h.waitingNames(folderId)) dropped.add(name);
          h.send("STOP", { folderId });
        } else {
          await h.answer((c) => outcomeFor(rand(), c));
        }
        await tick();
        expect(h.maxOpen()).toBeLessThanOrEqual(1);
      }

      await h.finishAll((c) => outcomeFor(rand(), c));
      await tick();

      const names = h.names();
      for (const name of picked) {
        const tried = names.filter((n) => n === name).length;
        const expected = dropped.has(name) ? 0 : 1;
        expect([run, name, tried]).toEqual([run, name, expected]);
      }
      for (const b of h.ended()) expect([run, b.done]).toEqual([run, b.total]);
      expect(h.maxOpen()).toBeLessThanOrEqual(1);
      expect([run, h.stateName()]).toEqual([run, "noPhotosToAdd"]);
      expect([run, h.adding()]).toEqual([run, false]);
    }
  }, 60_000);
});
