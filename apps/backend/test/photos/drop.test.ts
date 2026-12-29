import { describe, it, expect } from "vite-plus/test";
import { dropDeleted, type DropInput } from "../../src/photos/drop.ts";
import type { Drive } from "../../src/ports/drive-store.ts";
import { spoolNameFor } from "../../src/spool-name.ts";

function stubDrive(opts: {
  paths?: string[];
  fail?: boolean;
  live?: string[];
}): Drive & { cleared: string[]; swept: number } {
  const state = { cleared: [] as string[], swept: 0 };
  return {
    ...state,
    get cleared() {
      return state.cleared;
    },
    get swept() {
      return state.swept;
    },
    async clearDeleted() {
      state.swept += 1;
      if (opts.fail) return [new Error("index not here"), null];
      return [null, { paths: new Set(opts.paths ?? []) }];
    },
    clearEveryVersion: () => Promise.resolve([null, { cleared: 0 }]),
    async *list() {
      for (const path of opts.live ?? []) yield { path, size: 1, metadata: {} };
    },
    async clear(path: string) {
      state.cleared.push(path);
    },
  } as unknown as Drive & { cleared: string[]; swept: number };
}

function run(overrides: Partial<DropInput>) {
  const forgotten: string[] = [];
  const removedSpool: string[] = [];
  const logs: string[] = [];
  const input: DropInput = {
    others: [],
    kept: [],
    selfKey: "self",
    selfDrive: stubDrive({}),
    removed: {},
    spoolNames: [],
    forget: (k, id, ext) => void forgotten.push(`${k}:${id}${ext}`),
    removeSpool: (n) => void removedSpool.push(n),
    log: (e) => void logs.push(e),
    timeoutMs: 100,
    ...overrides,
  };
  return { result: dropDeleted(input), forgotten, removedSpool, logs };
}

describe("dropDeleted", () => {
  it("names every photo it cleared, and not one whose cached copy it could not drop", async () => {
    const r = run({
      others: [{ key: "a", drive: stubDrive({ paths: [] }) }],
      spoolNames: [
        spoolNameFor("a", "p1", ".jpg"),
        spoolNameFor("a", "p2", ".jpg"),
        spoolNameFor("a", "stuck", ".jpg"),
      ],
      forget: (_k, id) => {
        if (id === "stuck") throw new Error("disk busy");
      },
    });
    expect((await r.result).cleared).toEqual(["p1", "p2"]);
    expect(r.logs).toContain("error");
  });

  it("forgets a spooled photo its drive no longer has, and keeps one it still has", async () => {
    const a = stubDrive({ paths: ["/photos/keep.jpg"] });
    const r = run({
      others: [{ key: "a", drive: a }],
      spoolNames: [
        spoolNameFor("a", "gone", ".jpg"),
        spoolNameFor("a", "gone", "thumb.jpg"),
        spoolNameFor("a", "keep", ".jpg"),
      ],
    });
    expect(await r.result).toMatchObject({ dropped: 2, cleared: ["gone"] });
    expect(r.forgotten).toEqual(["a:gone.jpg", "a:gone"]);
  });

  it("a drive whose sweep failed leaves its spool untouched", async () => {
    const r = run({
      others: [{ key: "a", drive: stubDrive({ fail: true }) }],
      spoolNames: [spoolNameFor("a", "x", ".jpg")],
    });
    expect((await r.result).clearedDrives.size).toBe(0);
    expect(await r.result).toMatchObject({ dropped: 0, cleared: [] });
    expect(r.forgotten).toEqual([]);
    expect(r.logs).toContain("error");
  });

  it("a drive that throws is logged and does not stop the others", async () => {
    const boom = { clearDeleted: () => Promise.reject(new Error("closed")) } as unknown as Drive;
    const r = run({
      others: [
        { key: "a", drive: boom },
        { key: "b", drive: stubDrive({ paths: [] }) },
      ],
      spoolNames: [spoolNameFor("b", "x", ".jpg")],
    });
    expect(await r.result).toMatchObject({ dropped: 1, cleared: ["x"] });
    expect([...(await r.result).clearedDrives]).toEqual(["b"]);
    expect(r.logs).toContain("error");
  });

  it("does not count a drive whose tombstoned entry it could not clear", async () => {
    const cara = stubDrive({ paths: [], live: ["/photos/p1.jpg"] });
    cara.clear = () => Promise.reject(new Error("disk busy"));
    const r = run({
      others: [
        { key: "cara", drive: cara },
        { key: "b", drive: stubDrive({ paths: [] }) },
      ],
      removed: { "cara:p1": { removedAt: 1 } },
    });
    expect([...(await r.result).clearedDrives]).toEqual(["b"]);
    expect(r.logs).toContain("error");
  });

  it("never touches this phone's own spool files", async () => {
    const own = stubDrive({ paths: [] });
    const r = run({
      others: [{ key: "self", drive: own }],
      removed: { "self:x": {} },
      spoolNames: [spoolNameFor("self", "x", ".jpg")],
    });
    expect(await r.result).toMatchObject({ dropped: 0, cleared: [] });
    expect(own.cleared).toEqual([]);
  });

  it("clears the live entry of a photo the Admin removed, and its cached copy", async () => {
    const cara = stubDrive({
      paths: ["/photos/p1.jpg", "/photos/p2.jpg"],
      live: ["/photos/p1.jpg", "/photos/p2.jpg"],
    });
    const r = run({
      others: [{ key: "cara", drive: cara }],
      removed: { "cara:p1": { removedAt: 1 } },
      spoolNames: [spoolNameFor("cara", "p1", ".jpg"), spoolNameFor("cara", "p2", ".jpg")],
    });
    expect(await r.result).toMatchObject({ dropped: 1, cleared: ["p1"] });
    expect(cara.cleared).toEqual(["/photos/p1.jpg", "/thumbs/p1.jpg"]);
    expect(r.forgotten).toEqual(["cara:p1.jpg"]);
  });

  it("removes a leftover .tmp of a deleted photo and ignores foreign names", async () => {
    const r = run({
      others: [{ key: "a", drive: stubDrive({ paths: [] }) }],
      spoolNames: [`${spoolNameFor("a", "x", ".jpg")}.1.ab.tmp`, "notes.txt"],
    });
    expect(await r.result).toMatchObject({ dropped: 1, cleared: [] });
    expect(r.removedSpool).toHaveLength(1);
    expect(r.forgotten).toEqual([]);
  });
});

describe("own-drive drop after a failure part way", () => {
  it("a pass that stops after the photo entry still clears the thumb on the next pass", async () => {
    const entries = new Set(["/photos/x.jpg", "/thumbs/x.jpg"]);
    let failThumbDel = true;
    const selfDrive = {
      async *list(prefix: string) {
        for (const p of [...entries])
          if (p.startsWith(prefix)) yield { path: p, size: 1, metadata: {} };
      },
      async clear() {},
      async del(p: string) {
        if (p.startsWith("/thumbs/") && failThumbDel) {
          failThumbDel = false;
          throw new Error("store closed");
        }
        entries.delete(p);
      },
    } as unknown as Drive;
    await run({ selfDrive, removed: { "self:x": {} } }).result;
    await run({ selfDrive, removed: { "self:x": {} } }).result;
    expect([...entries]).toEqual([]);
  });
});
