import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { readFileSync } from "node:fs";
import nodePath from "node:path";
import { MAX_PICK } from "@justus/core";
import { listSharedIn, removeSharedIn, cleanSharedName } from "./inbox";
import type { Files, Paths } from "../ports/files";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files";

let files: FakeFiles;
const paths = nodePath as unknown as Paths;
const fixture = JSON.parse(
  readFileSync(
    nodePath.join(
      import.meta.dirname,
      "../../../../packages/core/fixtures/shared-in-batch.v1.json",
    ),
    "utf8",
  ),
);
const ID = fixture.id as string;

let dir: string;
beforeEach(() => {
  files = createFakeFiles();
  dir = files.mkdtempSync(nodePath.join("/", "shared-in-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** Writes a batch dir `name` with a manifest and the named files. */
function batch(name: string, manifest: unknown, fileNames: string[] = []) {
  const d = nodePath.join(dir, name);
  files.mkdirSync(d, { recursive: true });
  if (manifest !== undefined) {
    files.writeFileSync(
      nodePath.join(d, "batch.json"),
      typeof manifest === "string" ? manifest : JSON.stringify(manifest),
    );
  }
  for (const fileName of fileNames) files.writeFileSync(nodePath.join(d, fileName), fileName);
  return d;
}

const list = () => {
  const [e, listings] = listSharedIn({ dir, files, paths });
  if (e) throw e;
  return listings;
};
const fixtureFiles = ["0.jpeg", "copy-0-display.jpg", "copy-0-thumb.jpg", "1.png"];
const manifest = (over: Record<string, unknown> = {}) => ({ ...fixture, ...over });

describe("listSharedIn", () => {
  test("lists the fixture batch as picked media with type and url", () => {
    const d = batch(ID, fixture, fixtureFiles);
    expect(list()).toEqual([
      {
        batch: {
          id: ID,
          receivedAt: "2026-11-17T21:30:00.000Z",
          photos: [
            {
              path: nodePath.join(d, "copy-0-display.jpg"),
              original: nodePath.join(d, "0.jpeg"),
              thumb: nodePath.join(d, "copy-0-thumb.jpg"),
              name: "Beach.jpg",
              takenAt: "2026-08-01T12:00:00+02:00",
              type: "image/jpeg",
              url: `/shared-in/${ID}/0`,
            },
            {
              path: nodePath.join(d, "1.png"),
              name: "Map.png",
              type: "image/png",
              url: `/shared-in/${ID}/1`,
            },
          ],
        },
        originals: [nodePath.join(d, "0.jpeg"), nodePath.join(d, "1.png")],
      },
    ]);
  });

  test("a missing inbox is empty", () => {
    files.rmSync(dir, { recursive: true });
    expect(list()).toEqual([]);
  });

  test("an unreadable inbox is an error", () => {
    files.rmSync(dir, { recursive: true });
    files.writeFileSync(dir, "not a dir");
    const [e] = listSharedIn({ dir, files, paths });
    expect(e?.code).toBe("HOST_ERROR");
    files.rmSync(dir);
  });

  test("dot-prefixed (unfinished) batches are skipped without a log", () => {
    batch(`.tmp-${ID}`, fixture, fixtureFiles);
    expect(list()).toEqual([]);
    expect(console.error).not.toHaveBeenCalled();
  });

  test("a dir name that differs from the manifest id is skipped", () => {
    batch("other-id", fixture, fixtureFiles);
    expect(list()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      "[justus] shared-in.skip id=other-id reason=bad-manifest",
    );
  });

  test.each(["A..B", "x".repeat(65), "UPPER", "a b"])("id %s is refused", (id) => {
    batch(id, manifest({ id }), fixtureFiles);
    expect(list()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      "[justus] shared-in.skip id=invalid reason=bad-manifest",
    );
  });

  test("a dir name that is not an id is logged as invalid, never by name", () => {
    batch("Beach photo", fixture, fixtureFiles);
    list();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("Beach");
  });

  test.each([
    ["unparseable JSON", "{nope"],
    ["a non-object", "[1]"],
    ["items not an array", { ...fixture, items: "x" }],
    ["a newer version", { ...fixture, version: 2 }],
    ["a string version", { ...fixture, version: "1" }],
    ["no receivedAt", { ...fixture, receivedAt: undefined }],
  ])("%s is skipped as bad-manifest", (_n, m) => {
    batch(ID, m, fixtureFiles);
    expect(list()).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      `[justus] shared-in.skip id=${ID} reason=bad-manifest`,
    );
  });

  test("a missing manifest is skipped", () => {
    batch(ID, undefined, fixtureFiles);
    expect(list()).toEqual([]);
  });

  test.each(["../x.jpg", "a/b.jpg", ".hidden.jpg", "..jpg", "a b.jpg", `${"a".repeat(128)}.jpg`])(
    "item file %s is dropped",
    (file) => {
      batch(ID, manifest({ items: [{ file }] }), ["x.jpg"]);
      expect(list()).toEqual([]);
    },
  );

  test("a file outside the batch dir is not reachable through `..`", () => {
    files.writeFileSync(nodePath.join(dir, "secret.jpg"), "s");
    batch(ID, manifest({ items: [{ file: "../secret.jpg" }] }));
    expect(list()).toEqual([]);
  });

  test("a symlinked original is dropped", () => {
    const d = batch(ID, manifest({ items: [{ file: "0.jpg" }, { file: "1.png" }] }), ["1.png"]);
    files.writeFileSync(nodePath.join(dir, "outside.jpg"), "x");
    files.symlinkSync(nodePath.join(dir, "outside.jpg"), nodePath.join(d, "0.jpg"));
    const [only] = list();
    expect(only?.batch.photos.map((p) => p.name)).toEqual(["1.png"]);
    expect(only?.batch.photos[0]?.url).toBe(`/shared-in/${ID}/1`);
  });

  test("a missing original is dropped and a directory is not a file", () => {
    const d = batch(ID, manifest({ items: [{ file: "0.jpg" }, { file: "1.png" }] }));
    files.mkdirSync(nodePath.join(d, "1.png"));
    expect(list()).toEqual([]);
  });

  test("a symlinked copy drops both copies but keeps the original", () => {
    const d = batch(
      ID,
      manifest({ items: [{ file: "0.jpeg", display: "d.jpg", thumb: "t.jpg" }] }),
      ["0.jpeg", "t.jpg"],
    );
    files.symlinkSync(nodePath.join(dir, "0.jpeg"), nodePath.join(d, "d.jpg"));
    const [only] = list();
    expect(only?.batch.photos).toEqual([
      expect.objectContaining({ path: nodePath.join(d, "0.jpeg") }),
    ]);
    expect(only?.batch.photos[0]).not.toHaveProperty("thumb");
    expect(only?.batch.photos[0]).not.toHaveProperty("original");
  });

  test("a bad thumb drops both copies", () => {
    const d = batch(
      ID,
      manifest({ items: [{ file: "0.jpeg", display: "d.jpg", thumb: "../t.jpg" }] }),
      ["0.jpeg", "d.jpg"],
    );
    expect(list()[0]?.batch.photos[0]?.path).toBe(nodePath.join(d, "0.jpeg"));
  });

  test("a display copy without a thumb is kept", () => {
    const d = batch(ID, manifest({ items: [{ file: "0.jpeg", display: "d.jpg" }] }), [
      "0.jpeg",
      "d.jpg",
    ]);
    expect(list()[0]?.batch.photos[0]).toEqual(
      expect.objectContaining({
        path: nodePath.join(d, "d.jpg"),
        original: nodePath.join(d, "0.jpeg"),
      }),
    );
    expect(list()[0]?.batch.photos[0]).not.toHaveProperty("thumb");
  });

  test("an extension outside the allow-list is dropped with reason type", () => {
    batch(ID, manifest({ items: [{ file: "0.svg" }, { file: "1" }, { file: "2.JPG" }] }), [
      "0.svg",
      "1",
      "2.JPG",
    ]);
    const [only] = list();
    expect(only?.batch.photos.map((p) => [p.name, p.type])).toEqual([["2.JPG", "image/jpeg"]]);
    expect(console.error).toHaveBeenCalledWith(`[justus] shared-in.skip id=${ID} reason=type`);
  });

  test.each([
    ["a.jpg", "image/jpeg"],
    ["a.jpeg", "image/jpeg"],
    ["a.png", "image/png"],
    ["a.gif", "image/gif"],
    ["a.webp", "image/webp"],
    ["a.heic", "image/heic"],
  ])("%s serves as %s", (file, type) => {
    batch(ID, manifest({ items: [{ file }] }), [file]);
    expect(list()[0]?.batch.photos[0]?.type).toBe(type);
  });

  test("the name is cleaned, and falls back to the file name", () => {
    batch(
      ID,
      manifest({
        items: [
          { file: "0.jpg", name: "../a\u0000.jpg" },
          { file: "1.jpg", name: "///" },
          { file: "2.jpg", name: 5 },
        ],
      }),
      ["0.jpg", "1.jpg", "2.jpg"],
    );
    expect(list()[0]?.batch.photos.map((p) => p.name)).toEqual(["..a.jpg", "1.jpg", "2.jpg"]);
  });

  test("a takenAt that is not a date is dropped", () => {
    batch(
      ID,
      manifest({
        items: [
          { file: "0.jpg", takenAt: "yesterday" },
          { file: "1.jpg", takenAt: "2026-08-01T12:00:00Z" },
        ],
      }),
      ["0.jpg", "1.jpg"],
    );
    const photos = list()[0]?.batch.photos ?? [];
    expect(photos[0]).not.toHaveProperty("takenAt");
    expect(photos[1]).not.toHaveProperty("takenAt");
  });

  test("more items than a pick holds: lists the first ones", () => {
    const items = Array.from({ length: MAX_PICK + 1 }, (_, i) => ({ file: `${i}.jpg` }));
    batch(
      ID,
      manifest({ items }),
      items.map((i) => i.file),
    );
    const photos = list()[0]?.batch.photos ?? [];
    expect(photos).toHaveLength(MAX_PICK);
    const lastIndex = MAX_PICK - 1;
    expect(photos.at(-1)?.url).toBe(`/shared-in/${ID}/${lastIndex}`);
  });

  test("a batch says how many files its share had past the limit", () => {
    batch(ID, manifest({ leftOut: 3 }), fixtureFiles);
    expect(list()[0]?.batch.leftOut).toBe(3);
  });

  test("a batch says apart how many files could not be prepared and how many were past the limit", () => {
    batch(ID, manifest({ skipped: 2, leftOut: 3 }), fixtureFiles);
    expect(list()[0]?.batch).toMatchObject({ skipped: 2, leftOut: 3 });
  });

  test.each([undefined, 0, -1, 1.5, "3", null])("a left-out count of %j is no count", (leftOut) => {
    batch(ID, manifest({ leftOut }), fixtureFiles);
    expect(list()[0]?.batch).not.toHaveProperty("leftOut");
  });

  test("a batch whose items are all dropped is not listed", () => {
    batch(ID, manifest({ items: [{ file: "0.svg" }] }), ["0.svg"]);
    expect(list()).toEqual([]);
  });

  test("batches are ordered by receivedAt, then id", () => {
    const item = { items: [{ file: "0.jpg" }] };
    batch("b", { version: 1, id: "b", receivedAt: "2026-01-02T00:00:00.000Z", ...item }, ["0.jpg"]);
    batch("c", { version: 1, id: "c", receivedAt: "2026-01-01T00:00:00.000Z", ...item }, ["0.jpg"]);
    batch("a", { version: 1, id: "a", receivedAt: "2026-01-02T00:00:00.000Z", ...item }, ["0.jpg"]);
    expect(list().map((l) => l.batch.id)).toEqual(["c", "a", "b"]);
  });

  test("logs never carry file names", () => {
    batch(ID, manifest({ items: [{ file: "secret-name.svg" }] }), ["secret-name.svg"]);
    list();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret-name");
  });
});

describe("cleanSharedName", () => {
  test.each([
    ["a/b\\c.jpg", "abc.jpg"],
    ["x\u0007y\u007f", "xy"],
    ["", undefined],
    [undefined, undefined],
    ["a".repeat(300), "a".repeat(255)],
  ])("%j → %j", (raw, out) => {
    expect(cleanSharedName(raw)).toBe(out);
  });
});

describe("removeSharedIn", () => {
  const remove = (ids: unknown) => removeSharedIn({ dir, files, paths }, ids);

  test("removes the named batch dir and keeps other batches", () => {
    const d = batch(ID, fixture, fixtureFiles);
    const other = batch("other", { ...fixture, id: "other" });
    expect(remove([ID])).toEqual([null, 1]);
    expect(files.existsSync(d)).toBe(false);
    expect(files.existsSync(other)).toBe(true);
    expect(console.error).toHaveBeenCalledWith("[justus] shared-in.removed batches=1");
  });

  test("an id that is already gone is skipped, so removing twice is fine", () => {
    batch(ID, fixture);
    expect(remove([ID, "gone"])).toEqual([null, 1]);
    expect(remove([ID])).toEqual([null, 0]);
  });

  test("a gone or bad id does not stop the batches after it", () => {
    const d = batch(ID, fixture);
    const other = batch("other", { ...fixture, id: "other" });
    expect(remove(["gone", ID, "../x", "other"])).toEqual([null, 2]);
    expect(files.existsSync(d)).toBe(false);
    expect(files.existsSync(other)).toBe(false);
  });

  test("a bad id is skipped and never reaches a path", () => {
    const outside = nodePath.join(nodePath.dirname(dir), `outside-${nodePath.basename(dir)}`);
    files.mkdirSync(outside);
    expect(remove(["../" + nodePath.basename(outside), ".tmp-a", ""])).toEqual([null, 0]);
    expect(files.existsSync(outside)).toBe(true);
    expect(console.error).toHaveBeenCalledWith("[justus] shared-in.skip id=invalid reason=bad-id");
    files.rmSync(outside, { recursive: true });
  });

  test.each([undefined, "abc", [1], [null]])("ids %j is refused", (ids) => {
    const [e] = remove(ids);
    expect(e?.code).toBe("PLUGIN_ERROR");
    expect(e?.message).toBe("ids must be a list of batch ids");
  });

  test("a failing delete is a HOST_ERROR", () => {
    batch(ID, fixture);
    const failing: Files = {
      ...files,
      rmSync: () => {
        throw Object.assign(new Error("denied"), { code: "EACCES" });
      },
    };
    const [e] = removeSharedIn({ dir, files: failing, paths }, [ID]);
    expect(e?.code).toBe("HOST_ERROR");
    expect(e?.message).toBe("Cannot remove the shared photos: Error: denied");
  });
});

describe("shared videos", () => {
  const items = [
    { file: "0.jpeg" },
    { file: "1.video", name: "Waves.mp4" },
    { file: "2.video", error: "no-space" },
  ];

  test("are counted beside the photos, refused ones too", () => {
    batch(ID, manifest({ items }), ["0.jpeg", "1.video", "2.video"]);
    const [listing] = list();
    expect(listing?.batch.videos).toBe(2);
    expect(listing?.batch.photos.map((p) => p.name)).toEqual(["0.jpeg"]);
  });

  test("a batch of videos alone is listed", () => {
    batch(ID, manifest({ items: items.slice(1) }), ["1.video", "2.video"]);
    expect(list().map((l) => l.batch)).toEqual([
      { id: ID, receivedAt: fixture.receivedAt, photos: [], videos: 2 },
    ]);
  });

  test("a video the phone has already taken no longer waits", () => {
    batch(ID, manifest({ items }), ["0.jpeg"]);
    expect(list()[0]?.batch).not.toHaveProperty("videos");
    batch(ID, manifest({ items: items.slice(1) }));
    files.rmSync(nodePath.join(dir, ID, "0.jpeg"));
    expect(list()).toEqual([]);
  });
});
