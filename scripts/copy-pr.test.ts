import { describe, expect, test } from "vite-plus/test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readEdits } from "../apps/web/copy-edits-plugin.ts";
import { tmpdir } from "node:os";
// @ts-expect-error plain script without type declarations
import { applyEdits, catalogueText, prBody, prTitle } from "./copy-pr-lib.mjs";
import {
  keepSkipped,
  loadEdits,
  main,
  openPr,
  parseCatalogue,
  run,
  unsafeIo,
  writeText,
  // @ts-expect-error plain script without type declarations
} from "./copy-pr-main.mjs";

interface SpawnCall {
  command: string;
  args: string[];
  cwd?: string;
}

interface FakeSpawnOptions {
  failing?: string;
}

interface SpawnArgs {
  args: string[];
  cwd?: string;
}

interface TextOptions {
  text: string;
}

interface DestinationOptions {
  destination: string;
}

/** A spawn fake: every command succeeds, except the one whose args include `failing`. */
function fakeSpawn(calls: SpawnCall[], options: FakeSpawnOptions = {}) {
  return (command: string, spawnOptions: SpawnArgs) => {
    calls.push({ command, args: spawnOptions.args, cwd: spawnOptions.cwd });
    const failing = options.failing !== undefined && spawnOptions.args.includes(options.failing);
    return failing
      ? { status: 1, stdout: "", stderr: "rejected" }
      : { status: 0, stdout: "", stderr: "" };
  };
}

const main0 = {
  first: { text: "Old one", status: "draft", where: "w" },
  second: { text: "Old two", status: "draft", where: "w" },
  third: { text: "Three", status: "approved", where: "w" },
};

const CATALOGUE = "apps/web/src/copy/en.json";

describe("applyEdits", () => {
  test("applies an edit whose old text is still on main, and approves it", () => {
    const editsFile = { version: 1, edits: { first: { old: "Old one", new: "New one" } } };
    expect(applyEdits(main0, { editsFile })).toEqual({
      next: { ...main0, first: { text: "New one", status: "approved", where: "w" } },
      applied: [{ id: "first", old: "Old one", new: "New one" }],
      skipped: [],
    });
  });

  test("skips an id that is gone from en.json", () => {
    const editsFile = { version: 1, edits: { gone: { old: "x", new: "y" } } };
    expect(applyEdits(main0, { editsFile })).toEqual({
      next: main0,
      applied: [],
      skipped: [{ id: "gone", reason: "gone from en.json" }],
    });
  });

  test("skips an edit when main changed the text since it was edited", () => {
    const editsFile = { version: 1, edits: { second: { old: "Old two", new: "New two" } } };
    const changed = { ...main0, second: { text: "Someone else", status: "draft", where: "w" } };
    expect(applyEdits(changed, { editsFile })).toEqual({
      next: changed,
      applied: [],
      skipped: [
        { id: "second", reason: 'changed on main since you edited it (now: "Someone else")' },
      ],
    });
  });

  test("counts an edit as applied when main already has the new text", () => {
    const editsFile = { version: 1, edits: { third: { old: "Three", new: "Trois" } } };
    const alreadyNew = { ...main0, third: { text: "Trois", status: "draft", where: "w" } };
    expect(applyEdits(alreadyNew, { editsFile })).toEqual({
      next: { ...alreadyNew, third: { text: "Trois", status: "approved", where: "w" } },
      applied: [{ id: "third", old: "Three", new: "Trois" }],
      skipped: [],
    });
  });

  test("keeps key order and writes 2-space JSON with one trailing newline", () => {
    const editsFile = { version: 1, edits: { first: { old: "Old one", new: "New one" } } };
    const { next } = applyEdits(main0, { editsFile });
    expect(Object.keys(next)).toEqual(["first", "second", "third"]);
    expect(catalogueText(next)).toBe(`${JSON.stringify(next, undefined, 2)}\n`);
  });
});

describe("prTitle", () => {
  test("singular and plural", () => {
    expect(prTitle(1)).toBe("Approve reviewed copy (1 string)");
    expect(prTitle(2)).toBe("Approve reviewed copy (2 strings)");
  });
});

describe("prBody", () => {
  test("a table of id, old and new, then the skipped edits", () => {
    const applied = [{ id: "a", old: "One | two", new: "Uno" }];
    const skipped = [{ id: "b", reason: "gone from en.json" }];
    expect(prBody(applied, { skipped })).toBe(
      [
        "| id | old | new |",
        "| --- | --- | --- |",
        "| a | One \\| two | Uno |",
        "",
        "Not included:",
        "",
        "- b: gone from en.json",
        "",
      ].join("\n"),
    );
  });

  test("no skipped list when every edit applied", () => {
    const body = prBody([{ id: "a", old: "A", new: "B" }], { skipped: [] });
    expect(body).toBe("| id | old | new |\n| --- | --- | --- |\n| a | A | B |\n");
  });
});

describe("readEdits", () => {
  test("refuses a file of version 2", () => {
    const raw = JSON.stringify({ version: 2, edits: {} });
    const result = readEdits(raw);
    expect(result).toEqual({ left: "Unknown .copy-edits.json version 2: update justus" });
  });

  test("an absent file is empty", () => {
    expect(readEdits(undefined)).toEqual({ right: { version: 1, edits: {} } });
  });
});

describe("loadEdits", () => {
  test("no file is right(undefined)", () => {
    const io = { ...unsafeIo, exists: () => false };
    expect(loadEdits({ repoRoot: "/nowhere", io })).toEqual({ right: undefined });
  });

  test("a file with no edits is right(undefined)", () => {
    const io = { ...unsafeIo, exists: () => true, readFile: () => '{"version":1,"edits":{}}' };
    expect(loadEdits({ repoRoot: "/nowhere", io })).toEqual({ right: undefined });
  });

  test("a read failure is left", () => {
    const io = {
      ...unsafeIo,
      exists: () => true,
      readFile: () => {
        throw new Error("EACCES");
      },
    };
    expect(loadEdits({ repoRoot: "/nowhere", io })).toEqual({ left: "Error: EACCES" });
  });
});

describe("parseCatalogue", () => {
  test("parses en.json text", () => {
    expect(parseCatalogue('{"a":{"text":"A"}}')).toEqual({ right: { a: { text: "A" } } });
  });

  test("names the file when it is not JSON", () => {
    expect(parseCatalogue("{")).toEqual({ left: `${CATALOGUE} on origin/main is not valid JSON` });
  });
});

describe("run", () => {
  test("right is the command's stdout", () => {
    const io = { ...unsafeIo, spawn: () => ({ status: 0, stdout: "ok\n", stderr: "" }) };
    expect(run({ command: "git", args: ["status"], io })).toEqual({ right: "ok\n" });
  });

  test("a non-zero exit is left with the command and its stderr", () => {
    const io = { ...unsafeIo, spawn: () => ({ status: 2, stdout: "", stderr: "boom" }) };
    expect(run({ command: "git", args: ["push", "origin"], io })).toEqual({
      left: "git push origin failed:\nboom",
    });
  });

  test("a command that cannot start is left with its error", () => {
    const error = new Error("spawn gh ENOENT");
    const io = { ...unsafeIo, spawn: () => ({ error }) };
    expect(run({ command: "gh", args: ["pr"], io })).toEqual({
      left: "gh failed: spawn gh ENOENT",
    });
  });
});

describe("writeText", () => {
  test("writes a temporary file and renames it over the path", () => {
    const calls: string[] = [];
    const io = {
      ...unsafeIo,
      writeFile: (path: string, options: TextOptions) =>
        calls.push(`write ${path} ${options.text}`),
      rename: (source: string, options: DestinationOptions) =>
        calls.push(`rename ${source} ${options.destination}`),
    };
    expect(writeText({ path: "/x/en.json", text: "{}", io })).toEqual({ right: undefined });
    expect(calls).toEqual(["write /x/en.json.tmp {}", "rename /x/en.json.tmp /x/en.json"]);
  });

  test("a failed write is left, and nothing is renamed", () => {
    const calls: string[] = [];
    const io = {
      ...unsafeIo,
      writeFile: () => {
        throw new Error("ENOSPC");
      },
      rename: () => calls.push("rename"),
    };
    expect(writeText({ path: "/x/en.json", text: "{}", io })).toEqual({ left: "Error: ENOSPC" });
    expect(calls).toEqual([]);
  });
});

describe("keepSkipped", () => {
  const edits = { version: 1, edits: { a: { old: "A", new: "B" }, b: { old: "C", new: "D" } } };

  test("with nothing skipped, the sent file is copied and the edits file removed", () => {
    const calls: string[] = [];
    const io = {
      ...unsafeIo,
      copyFile: (source: string, options: DestinationOptions) =>
        calls.push(`copy ${source} ${options.destination}`),
      unlink: (path: string) => calls.push(`unlink ${path}`),
    };
    keepSkipped({ stamped: "20261209-1200", skipped: [], edits, repoRoot: "/r", io });
    expect(calls).toEqual([
      "copy /r/.copy-edits.json /r/.copy-edits.sent-20261209-1200.json",
      "unlink /r/.copy-edits.json",
    ]);
  });

  test("with a skipped id, the edits file keeps only that edit", () => {
    const written: string[] = [];
    const io = {
      ...unsafeIo,
      copyFile: () => undefined,
      writeFile: (path: string, options: TextOptions) => written.push(`${path}|${options.text}`),
      rename: () => undefined,
    };
    const skipped = [{ id: "b", reason: "gone from en.json" }];
    keepSkipped({ stamped: "s", skipped, edits, repoRoot: "/r", io });
    const kept = { version: 1, edits: { b: edits.edits.b } };
    expect(written).toEqual([`/r/.copy-edits.json.tmp|${JSON.stringify(kept, undefined, 2)}\n`]);
  });
});

describe("openPr", () => {
  const options = {
    branch: "copy-edits-test",
    worktree: "/tmp/copy-pr-x/wt",
    title: "Approve reviewed copy (1 string)",
    body: "body\n",
    catalogue: "{}\n",
    repoRoot: "/r",
  };

  test("when every step succeeds, the worktree is removed and the PR URL is returned", () => {
    const calls: SpawnCall[] = [];
    const io = {
      ...unsafeIo,
      spawn: fakeSpawn(calls),
      writeFile: () => undefined,
      rename: () => undefined,
    };
    expect(openPr({ ...options, io })).toEqual({ right: "" });
    expect(calls.map((call) => call.args[0])).toEqual([
      "worktree",
      "add",
      "commit",
      "push",
      "pr",
      "worktree",
    ]);
  });

  test("a failed push removes the worktree and the local branch", () => {
    const calls: SpawnCall[] = [];
    const io = {
      ...unsafeIo,
      spawn: fakeSpawn(calls, { failing: "push" }),
      writeFile: () => undefined,
      rename: () => undefined,
    };
    expect(openPr({ ...options, io })).toEqual({
      left: "git push -u origin copy-edits-test failed:\nrejected",
    });
    expect(calls.slice(-2)).toEqual([
      { command: "git", args: ["worktree", "remove", "--force", options.worktree], cwd: "/r" },
      { command: "git", args: ["branch", "-D", "copy-edits-test"], cwd: "/r" },
    ]);
  });
});

describe("main with fake io", () => {
  const CATALOGUE_JSON = JSON.stringify({
    first: { text: "Old one", status: "draft", where: "w" },
  });

  function saveEdits(text: string): string {
    const dir = mkdtempSync(join(tmpdir(), "copy-pr-main-"));
    writeFileSync(join(dir, ".copy-edits.json"), text);
    return dir;
  }

  interface GitShowOptions {
    ghStatus: number;
    catalogue: string;
  }

  function gitShowSpawn(calls: SpawnCall[], options: GitShowOptions) {
    return (command: string, spawnOptions: SpawnArgs) => {
      calls.push({ command, args: spawnOptions.args, cwd: spawnOptions.cwd });
      if (command === "gh") {
        return { status: options.ghStatus, stdout: "", stderr: "not logged in" };
      }
      if (spawnOptions.args[0] === "show") {
        return { status: 0, stdout: options.catalogue, stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };
  }

  const EDITS = JSON.stringify({
    version: 1,
    edits: { first: { old: "Old one", new: "New one" } },
  });

  function capture(spawn: unknown) {
    const printed: string[] = [];
    const errors: string[] = [];
    const exit: number[] = [];
    const io = {
      ...unsafeIo,
      spawn,
      print: (text: string) => printed.push(text),
      printError: (text: string) => errors.push(text),
      setExitCode: (code: number) => exit.push(code),
    };
    return { io, printed, errors, exit };
  }

  test("not logged in to gh: refuses before any git call and exits 1", () => {
    const calls: SpawnCall[] = [];
    const { io, printed, errors, exit } = capture(
      gitShowSpawn(calls, { ghStatus: 1, catalogue: CATALOGUE_JSON }),
    );
    main({ argv: [], repoRoot: saveEdits(EDITS), io });
    expect(calls).toEqual([{ command: "gh", args: ["auth", "status"], cwd: undefined }]);
    expect(printed).toEqual([]);
    expect(errors).toEqual(["gh is not logged in. Run gh auth login."]);
    expect(exit).toEqual([1]);
  });

  test("dry-run does not ask gh and prints the approval", () => {
    const calls: SpawnCall[] = [];
    const { io, printed, errors, exit } = capture(
      gitShowSpawn(calls, { ghStatus: 1, catalogue: CATALOGUE_JSON }),
    );
    main({ argv: ["--dry-run"], repoRoot: saveEdits(EDITS), io });
    expect(calls.map((call) => call.command)).toEqual(["git", "git"]);
    expect(calls.map((call) => call.args[0])).toEqual(["fetch", "show"]);
    expect(errors).toEqual([]);
    expect(exit).toEqual([]);
    const body = prBody([{ id: "first", old: "Old one", new: "New one" }], { skipped: [] });
    expect(printed).toEqual([
      `Approving 1 strings:\n  first\n    Old one\n    -> New one\n\nPR title: Approve reviewed copy (1 string)\n\n${body}\nDry run: nothing changed.`,
    ]);
  });

  test("nothing applies: exits 1, opens no branch, and names the reason", () => {
    const calls: SpawnCall[] = [];
    const moved = JSON.stringify({ first: { text: "Moved", status: "draft", where: "w" } });
    const { io, printed, errors, exit } = capture(
      gitShowSpawn(calls, { ghStatus: 0, catalogue: moved }),
    );
    main({ argv: [], repoRoot: saveEdits(EDITS), io });
    expect(printed).toEqual([]);
    expect(errors).toEqual([
      'No edit applies to origin/main; nothing to approve.\nfirst: changed on main since you edited it (now: "Moved")',
    ]);
    expect(exit).toEqual([1]);
    expect(calls.some((call) => call.args.includes("push"))).toBe(false);
  });
});
