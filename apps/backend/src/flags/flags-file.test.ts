import { describe, expect, it } from "vite-plus/test";
import {
  addFlag,
  capNote,
  collectFlags,
  emptyFlagsFile,
  FLAG_NOTE_MAX,
  FLAGS_KEEP_MAX,
  type FlagsFile,
  parseFlagsFile,
  parseFlagsText,
  serializeFlagsFile,
} from "./flags-file";

const KEY_A = "a".repeat(64);
const KEY_B = "b".repeat(64);
const KEY_C = "c".repeat(64);

interface EntryOptions {
  at: number;
  extra?: Record<string, unknown>;
}

function entry(driveKey: string, options: EntryOptions): Record<string, unknown> {
  return { about: { driveKey }, reason: "spam", at: options.at, ...options.extra };
}

function fileWith(flags: Record<string, unknown>): unknown {
  return { version: 1, flags };
}

function nameOf(driveKey: string): string {
  const names: Record<string, string> = { [KEY_A]: "Ann", [KEY_B]: "Ben", [KEY_C]: "Cy" };
  return names[driveKey] ?? "";
}

describe("parseFlagsFile", () => {
  it("keeps valid entries and skips malformed ones", () => {
    const parsed = parseFlagsFile(
      fileWith({
        good: entry(KEY_A, { at: 1 }),
        badReason: { about: { driveKey: KEY_A }, reason: "rude", at: 2 },
        badKey: { about: { driveKey: "xyz" }, reason: "spam", at: 3 },
        badAt: { about: { driveKey: KEY_A }, reason: "spam", at: "4" },
        notAnObject: "nope",
        missing: undefined,
      }),
    );
    expect(Object.keys(parsed.flags)).toEqual(["good"]);
  });

  it("skips an entry whose id is empty or too long", () => {
    const parsed = parseFlagsFile(
      fileWith({ "": entry(KEY_A, { at: 1 }), ["x".repeat(129)]: entry(KEY_A, { at: 2 }) }),
    );
    expect(parsed).toEqual(emptyFlagsFile());
  });

  it("lowercases the drive key and keeps the photo id", () => {
    const parsed = parseFlagsFile(
      fileWith({
        f1: { about: { driveKey: KEY_A.toUpperCase(), photoId: "p1" }, reason: "other", at: 5 },
      }),
    );
    expect(parsed).toEqual({
      version: 1,
      flags: { f1: { about: { driveKey: KEY_A, photoId: "p1" }, reason: "other", at: 5 } },
    });
  });

  it("treats a wrong version, a non-object and a missing flags map as empty", () => {
    expect(parseFlagsFile({ version: 2, flags: { f: entry(KEY_A, { at: 1 }) } })).toEqual(
      emptyFlagsFile(),
    );
    expect(parseFlagsFile(undefined)).toEqual(emptyFlagsFile());
    expect(parseFlagsFile([1, 2])).toEqual(emptyFlagsFile());
    expect(parseFlagsFile({ version: 1 })).toEqual(emptyFlagsFile());
  });

  it("caps a note at 500 characters and drops a blank one", () => {
    const parsed = parseFlagsFile(
      fileWith({ f: entry(KEY_A, { at: 1, extra: { note: "n".repeat(900) } }) }),
    );
    expect(parsed.flags.f?.note).toHaveLength(FLAG_NOTE_MAX);
    const blank = parseFlagsFile(fileWith({ f: entry(KEY_A, { at: 1, extra: { note: "   " } }) }));
    expect(blank.flags.f?.note).toBeUndefined();
  });
});

describe("parseFlagsText", () => {
  it("reads JSON text and treats bad or missing text as empty", () => {
    const text = JSON.stringify(fileWith({ f: entry(KEY_A, { at: 1 }) }));
    expect(Object.keys(parseFlagsText(text).flags)).toEqual(["f"]);
    expect(parseFlagsText("{not json")).toEqual(emptyFlagsFile());
    expect(parseFlagsText(undefined)).toEqual(emptyFlagsFile());
  });
});

describe("capNote", () => {
  it("counts characters, not UTF-16 units", () => {
    const emoji = "😀".repeat(FLAG_NOTE_MAX + 1);
    expect(Array.from(capNote(emoji) ?? "")).toHaveLength(FLAG_NOTE_MAX);
  });
});

describe("addFlag", () => {
  it("appends an entry under a new id and keeps the old ones", () => {
    const first = addFlag({
      file: emptyFlagsFile(),
      id: "one",
      about: { driveKey: KEY_B },
      reason: "harassment",
      note: " hi ",
      at: 10,
    });
    const second = addFlag({
      file: first,
      id: "two",
      about: { driveKey: KEY_C, photoId: "p9" },
      reason: "violence",
      note: undefined,
      at: 20,
    });
    expect(second).toEqual({
      version: 1,
      flags: {
        one: { about: { driveKey: KEY_B }, reason: "harassment", note: "hi", at: 10 },
        two: { about: { driveKey: KEY_C, photoId: "p9" }, reason: "violence", at: 20 },
      },
    });
  });

  it("does not overwrite an id already in the file", () => {
    const file = addFlag({
      file: emptyFlagsFile(),
      id: "x",
      about: { driveKey: KEY_A },
      reason: "spam",
      note: undefined,
      at: 1,
    });
    const again = addFlag({
      file,
      id: "x",
      about: { driveKey: KEY_B },
      reason: "other",
      note: undefined,
      at: 2,
    });
    expect(again).toBe(file);
  });

  it("keeps only the newest FLAGS_KEEP_MAX entries", () => {
    let file = emptyFlagsFile();
    for (let i = 0; i <= FLAGS_KEEP_MAX; i++) {
      file = addFlag({
        file,
        id: `f${i}`,
        about: { driveKey: KEY_B },
        reason: "spam",
        note: undefined,
        at: i,
      });
    }
    const ids = Object.keys(file.flags);
    expect(ids).toHaveLength(FLAGS_KEEP_MAX);
    expect(file.flags).not.toHaveProperty("f0");
    expect(file.flags).toHaveProperty(`f${FLAGS_KEEP_MAX}`);
  });

  it("keeps new entries in a full file when the phone's clock is behind", () => {
    let file = emptyFlagsFile();
    for (let i = 0; i < FLAGS_KEEP_MAX; i++) {
      file = addFlag({
        file,
        id: `f${i}`,
        about: { driveKey: KEY_B },
        reason: "spam",
        note: undefined,
        at: 1_000 + i,
      });
    }
    for (const id of ["late-one", "late-two"]) {
      const text = serializeFlagsFile(file);
      file = addFlag({
        file: parseFlagsText(text),
        id,
        about: { driveKey: KEY_C },
        reason: "violence",
        note: undefined,
        at: id === "late-one" ? 6 : 5,
      });
    }
    expect(Object.keys(file.flags)).toHaveLength(FLAGS_KEEP_MAX);
    expect(file.flags).toHaveProperty("late-one");
    expect(file.flags).toHaveProperty("late-two");
    expect(file.flags).not.toHaveProperty("f1");
    expect(file.flags).toHaveProperty("f2");
  });

  it("round-trips through serialize and parse", () => {
    const file = addFlag({
      file: emptyFlagsFile(),
      id: "r",
      about: { driveKey: KEY_A },
      reason: "spam",
      note: "n",
      at: 3,
    });
    expect(parseFlagsText(serializeFlagsFile(file))).toEqual(file);
  });
});

describe("collectFlags", () => {
  function fileOf(flags: Record<string, unknown>): FlagsFile {
    return parseFlagsFile(fileWith(flags));
  }

  it("merges files from several drives, newest first, with names", () => {
    const collected = collectFlags({
      files: [
        { from: { driveKey: KEY_A, name: "Ann" }, file: fileOf({ old: entry(KEY_B, { at: 5 }) }) },
        {
          from: { driveKey: KEY_C.toUpperCase(), name: "Cy" },
          file: fileOf({ new: entry(KEY_A, { at: 9 }) }),
        },
      ],
      dismissed: new Set(),
      nameOf,
    });
    expect(collected).toEqual([
      {
        id: "new",
        from: { driveKey: KEY_C, name: "Cy" },
        about: { driveKey: KEY_A, name: "Ann" },
        reason: "spam",
        at: 9,
      },
      {
        id: "old",
        from: { driveKey: KEY_A, name: "Ann" },
        about: { driveKey: KEY_B, name: "Ben" },
        reason: "spam",
        at: 5,
      },
    ]);
  });

  it("drops dismissed ids", () => {
    const collected = collectFlags({
      files: [
        {
          from: { driveKey: KEY_A, name: "Ann" },
          file: fileOf({ keep: entry(KEY_B, { at: 1 }), gone: entry(KEY_B, { at: 2 }) }),
        },
      ],
      dismissed: new Set(["gone"]),
      nameOf,
    });
    expect(collected.map((flag) => flag.id)).toEqual(["keep"]);
  });

  it("lists a flag once when two files hold the same id", () => {
    const shared = fileOf({ same: entry(KEY_B, { at: 1 }) });
    const collected = collectFlags({
      files: [
        { from: { driveKey: KEY_A, name: "Ann" }, file: shared },
        { from: { driveKey: KEY_C, name: "Cy" }, file: shared },
      ],
      dismissed: new Set(),
      nameOf,
    });
    expect(collected).toHaveLength(1);
  });

  it("returns an empty list when there are no files", () => {
    expect(collectFlags({ files: [], dismissed: new Set(), nameOf })).toEqual([]);
  });
});
