import { ok } from "@ekrooh/bare/core";
import path from "node:path";
import { beforeEach, describe, expect, test } from "vite-plus/test";
import { createFakeFiles, type FakeFiles } from "../../test/fakes/fake-files";
import { createPictureStore, PICTURE_BAD_IDENTITY, type PictureStore } from "./picture-store";

let files: FakeFiles;
let dir = "";
beforeEach(() => {
  files = createFakeFiles();
  dir = files.mkdtempSync(path.join("/", "pictures-"));
});

/** A store on the same folder, as after the app starts again. */
function open(): PictureStore {
  return createPictureStore({ dir, files, paths: path });
}

const ADA = "a".repeat(64);
const BEN = "b".repeat(64);
const CAT = "c".repeat(64);
const JPEG_1 = new Uint8Array([0xff, 0xd8, 1, 2, 3]);
const JPEG_2 = new Uint8Array([0xff, 0xd8, 9, 9]);

describe("picture store", () => {
  test("a missing picture reads as undefined", () => {
    const store = open();
    expect(store.own()).toBeUndefined();
    expect(store.of(ADA)).toBeUndefined();
  });

  test("own and others' pictures round trip", () => {
    const store = open();
    expect(store.setOwn(JPEG_1)).toEqual(ok(true));
    expect(store.set({ identity: ADA, bytes: JPEG_2 })).toEqual(ok(true));
    expect(store.own()).toEqual(JPEG_1);
    expect(store.of(ADA)).toEqual(JPEG_2);
    expect(store.of(BEN)).toBeUndefined();
  });

  test("pictures are still there after a new instance starts", () => {
    open().setOwn(JPEG_1);
    open().set({ identity: ADA, bytes: JPEG_2 });
    expect(open().own()).toEqual(JPEG_1);
    expect(open().of(ADA)).toEqual(JPEG_2);
  });

  test("a new picture replaces the old one", () => {
    const store = open();
    store.set({ identity: ADA, bytes: JPEG_1 });
    expect(store.set({ identity: ADA, bytes: JPEG_2 })).toEqual(ok(true));
    expect(open().of(ADA)).toEqual(JPEG_2);
  });

  test("the same bytes count as unchanged and are not rewritten", () => {
    const store = open();
    store.set({ identity: ADA, bytes: JPEG_1 });
    expect(store.set({ identity: ADA, bytes: JPEG_1 })).toEqual(ok(false));
    expect(store.setOwn(JPEG_1)).toEqual(ok(true));
    expect(store.setOwn(JPEG_1)).toEqual(ok(false));
  });

  test("undefined bytes delete a picture; deleting nothing is unchanged", () => {
    const store = open();
    store.set({ identity: ADA, bytes: JPEG_1 });
    expect(store.set({ identity: ADA, bytes: undefined })).toEqual(ok(true));
    expect(open().of(ADA)).toBeUndefined();
    expect(store.set({ identity: ADA, bytes: undefined })).toEqual(ok(false));
    expect(store.setOwn(undefined)).toEqual(ok(false));
  });

  test("keepOnly deletes everyone else's pictures and keeps the own one", () => {
    const store = open();
    store.setOwn(JPEG_1);
    store.set({ identity: ADA, bytes: JPEG_2 });
    store.set({ identity: BEN, bytes: JPEG_2 });
    expect(store.keepOnly([ADA])).toEqual(ok(true));
    expect(open().own()).toEqual(JPEG_1);
    expect(open().of(ADA)).toEqual(JPEG_2);
    expect(open().of(BEN)).toBeUndefined();
  });

  test("keepOnly tells false when nothing was removed", () => {
    const store = open();
    store.set({ identity: ADA, bytes: JPEG_1 });
    expect(store.keepOnly([ADA, BEN])).toEqual(ok(false));
    expect(open().keepOnly([])).toEqual(ok(true));
    expect(open().keepOnly([])).toEqual(ok(false));
  });

  test("keepOnly on a folder that does not exist yet changes nothing", () => {
    expect(open().keepOnly([ADA])).toEqual(ok(false));
  });

  test("an identity that is not 64 lowercase hex characters is refused", () => {
    const store = open();
    const bad = [
      "../x",
      "../../" + ADA,
      "A".repeat(64),
      "a".repeat(63),
      `${ADA}/..`,
      "g".repeat(64),
    ];
    for (const identity of bad) {
      const [error] = store.set({ identity, bytes: JPEG_1 });
      expect(error?.code).toBe(PICTURE_BAD_IDENTITY);
      expect(store.of(identity)).toBeUndefined();
    }
    expect(files.readdirSync(dir)).toEqual([]);
  });

  test("keepOnly ignores malformed identities and never deletes unrelated files", () => {
    const store = open();
    store.set({ identity: CAT, bytes: JPEG_1 });
    files.writeFileSync(path.join(dir, "notes.txt"), "keep");
    expect(store.keepOnly(["../x", ADA])).toEqual(ok(true));
    expect(open().of(CAT)).toBeUndefined();
    expect(files.readFileSync(path.join(dir, "notes.txt"), "utf8")).toBe("keep");
  });

  test("identities lists the people with a picture, never the own one", () => {
    const store = open();
    expect(store.identities()).toEqual([]);
    store.setOwn(JPEG_1);
    store.set({ identity: ADA, bytes: JPEG_2 });
    store.set({ identity: BEN, bytes: JPEG_2 });
    files.writeFileSync(path.join(dir, "notes.txt"), "keep");
    expect([...store.identities()].sort()).toEqual([ADA, BEN].sort());
    store.set({ identity: BEN, bytes: undefined });
    expect(store.identities()).toEqual([ADA]);
  });

  test("identities is empty when the folder is unreadable", () => {
    const store = open();
    store.set({ identity: ADA, bytes: JPEG_1 });
    const broken = {
      ...files,
      readdirSync: () => {
        throw new Error("EIO");
      },
    };
    expect(createPictureStore({ dir, files: broken, paths: path }).identities()).toEqual([]);
  });

  test("an unreadable file reads as no picture", () => {
    const store = open();
    store.set({ identity: ADA, bytes: JPEG_1 });
    const broken = {
      ...files,
      readFileSync: () => {
        throw new Error("EIO");
      },
    };
    const unreadable = createPictureStore({ dir, files: broken, paths: path });
    expect(unreadable.of(ADA)).toBeUndefined();
    expect(unreadable.own()).toBeUndefined();
  });
});
