import { expect, test } from "vite-plus/test";
import { entryIo, main, runsAsScript, unitTestIoFindings, unsafeIo } from "./check-unit-test-io.ts";

/**
 * Module specifiers and call names are assembled at runtime so that this file
 * does not contain the literal patterns the check looks for.
 */
const fsModule = ["node", "fs"].join(":");
const fsPromisesModule = ["node", "fs/promises"].join(":");
const childProcessModule = ["node", "child_process"].join(":");
const bareChildProcessModule = ["child", "process"].join("_");

const writeNames = [
  "writeFile",
  "writeFileSync",
  "appendFile",
  "appendFileSync",
  "mkdir",
  "mkdirSync",
  "rm",
  "rmSync",
  "rename",
  "renameSync",
  "unlink",
  "unlinkSync",
  "symlink",
  "symlinkSync",
  "copyFile",
  "copyFileSync",
  "cp",
  "cpSync",
  "rmdir",
  "rmdirSync",
  "truncate",
  "truncateSync",
  "chmod",
  "chmodSync",
  "utimes",
  "utimesSync",
  "link",
  "linkSync",
  "createWriteStream",
  "write",
  "writeSync",
  "open",
  "openSync",
  "mkdtemp",
  "mkdtempSync",
  "promises",
];

interface ImportLineOptions {
  clause: string;
  from: string;
}

interface FindingsOptions {
  text: string;
}

function importLine(options: ImportLineOptions) {
  return `import ${options.clause} from "${options.from}";`;
}

function findings(path: string, options: FindingsOptions) {
  return unitTestIoFindings([{ path, text: options.text }]);
}

function fakeIo(files: Record<string, string>) {
  const printed: string[] = [];
  const io = {
    listFiles: () => Object.keys(files),
    readFile: (path: string) => files[path],
    print: (line: string) => printed.push(line),
  };
  return { io, printed };
}

test("flags a child_process import", () => {
  const text = importLine({ clause: "{ spawnSync }", from: childProcessModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports child_process" },
  ]);
});

test("flags a bare child_process import", () => {
  const text = importLine({ clause: "{ spawnSync }", from: bareChildProcessModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports child_process" },
  ]);
});

test("allows a mkdtempSync method call on an injected fake", () => {
  const text = `const dir = files.${"mkdtempSync"}("/phone-");`;
  expect(findings("scripts/a.test.ts", { text })).toEqual([]);
});

test("flags a mkdtempSync named import from node:fs", () => {
  const text = importLine({ clause: "{ mkdtempSync }", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports mkdtempSync from fs" },
  ]);
});

test("flags a tmpdir() call", () => {
  const text = `const root = ${"tmpdir"}();`;
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "calls tmpdir()" },
  ]);
});

test("flags a homedir() call", () => {
  const text = `const home = ${"homedir"}();`;
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "calls homedir()" },
  ]);
});

test("flags a makeTmpDir() call", () => {
  const text = `const dir = await ${"makeTmpDir"}("case");`;
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "calls makeTmpDir()" },
  ]);
});

test("flags each write-family named import from node:fs", () => {
  for (const name of writeNames) {
    const text = importLine({ clause: `{ ${name} }`, from: fsModule });
    expect(findings("scripts/a.test.ts", { text })).toEqual([
      { path: "scripts/a.test.ts", line: 1, what: `imports ${name} from fs` },
    ]);
  }
});

test("flags a require of child_process with or without the node: prefix", () => {
  const text = [
    `const a = require("${childProcessModule}");`,
    `const b = require("${bareChildProcessModule}");`,
  ].join("\n");
  expect(findings("scripts/a.test.js", { text })).toEqual([
    { path: "scripts/a.test.js", line: 1, what: "imports child_process" },
    { path: "scripts/a.test.js", line: 2, what: "imports child_process" },
  ]);
});

test("flags each write-family name destructured from a require of node:fs", () => {
  for (const name of writeNames) {
    const text = `const { ${name} } = require("${fsModule}");`;
    expect(findings("scripts/a.test.js", { text })).toEqual([
      { path: "scripts/a.test.js", line: 1, what: `imports ${name} from fs` },
    ]);
  }
});

test("flags a write name destructured from a require of node:fs/promises", () => {
  const text = `const { writeFile } = require("${fsPromisesModule}");`;
  expect(findings("scripts/a.test.js", { text })).toEqual([
    { path: "scripts/a.test.js", line: 1, what: "imports writeFile from fs/promises" },
  ]);
});

test("allows read names destructured from a require of node:fs", () => {
  const text = `const { readFileSync, existsSync } = require("${fsModule}");`;
  expect(findings("scripts/a.test.js", { text })).toEqual([]);
});

test("does not flag a dynamic import of node:fs", () => {
  const text = `const fs = await import("${fsModule}");`;
  expect(findings("scripts/a.test.ts", { text })).toEqual([]);
});

test("flags a promises named import from node:fs", () => {
  const text = importLine({ clause: "{ promises as fsp }", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports promises from fs" },
  ]);
});

test("checks test files with .js, .mts and .tsx names and still skips e2e ones", () => {
  const text = `const root = ${"tmpdir"}();`;
  for (const path of ["scripts/a.test.js", "scripts/a.test.mts", "src/a.test.tsx"]) {
    expect(findings(path, { text })).toEqual([{ path, line: 1, what: "calls tmpdir()" }]);
  }
  for (const path of ["scripts/a.e2e.test.js", "scripts/a.e2e.test.mts", "src/a.e2e.test.tsx"]) {
    expect(findings(path, { text })).toEqual([]);
  }
});

test("flags a write-family named import from node:fs/promises", () => {
  const text = importLine({ clause: "{ writeFile }", from: fsPromisesModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports writeFile from fs/promises" },
  ]);
});

test("reports a write name inside a multi-line import at its own line", () => {
  const text = ["import {", "  readFileSync,", "  rm,", `} from "${fsModule}";`].join("\n");
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 3, what: "imports rm from fs" },
  ]);
});

test("flags an aliased write import by its imported name", () => {
  const text = importLine({ clause: "{ writeFile as save }", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports writeFile from fs" },
  ]);
});

test("flags a write name mixed with read names on one line", () => {
  const text = importLine({ clause: "{ readFileSync, writeFileSync }", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports writeFileSync from fs" },
  ]);
});

test("flags a default node:fs import", () => {
  const text = importLine({ clause: "fs", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports the whole fs module" },
  ]);
});

test("flags a namespace node:fs import", () => {
  const text = importLine({ clause: "* as fs", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports the whole fs module" },
  ]);
});

test("flags a default node:fs/promises import", () => {
  const text = importLine({ clause: "fs", from: fsPromisesModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports the whole fs/promises module" },
  ]);
});

test("allows named read imports from node:fs", () => {
  const text = importLine({ clause: "{ readFileSync, existsSync, readdirSync }", from: fsModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([]);
});

test("allows a named read import from node:fs/promises", () => {
  const text = importLine({ clause: "{ readFile }", from: fsPromisesModule });
  expect(findings("scripts/a.test.ts", { text })).toEqual([]);
});

test("reports the right line for a flagged pattern after clean lines", () => {
  const text = [
    "const a = 1;",
    "",
    "// a comment",
    `const root = ${"tmpdir"}();`,
    importLine({ clause: "{ writeFile }", from: fsPromisesModule }),
  ].join("\n");
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 4, what: "calls tmpdir()" },
    { path: "scripts/a.test.ts", line: 5, what: "imports writeFile from fs/promises" },
  ]);
});

test("ignores flagged patterns inside comment lines", () => {
  const text = [`// const root = ${"tmpdir"}();`, ` * const home = ${"homedir"}();`].join("\n");
  expect(findings("scripts/a.test.ts", { text })).toEqual([]);
});

test("skips every flagged pattern in e2e test files", () => {
  const text = [
    importLine({ clause: "{ spawnSync }", from: childProcessModule }),
    `const a = ${"mkdtemp"}("x");`,
    importLine({ clause: "fs", from: fsModule }),
  ].join("\n");
  for (const path of ["scripts/x.e2e.test.ts", "apps/foo/x.e2e.test.ts"]) {
    expect(findings(path, { text })).toEqual([]);
  }
});

test("skips every flagged pattern under an e2e folder", () => {
  const text = [
    importLine({ clause: "{ writeFile }", from: fsModule }),
    `const root = ${"tmpdir"}();`,
  ].join("\n");
  for (const path of ["e2e/flows.test.ts", "apps/foo/e2e/flows.test.ts"]) {
    expect(findings(path, { text })).toEqual([]);
  }
});

test("skips non-test files", () => {
  const text = [
    importLine({ clause: "{ writeFile }", from: fsModule }),
    `const root = ${"tmpdir"}();`,
  ].join("\n");
  for (const path of ["scripts/x.mjs", "src/io.ts"]) {
    expect(findings(path, { text })).toEqual([]);
  }
});

test("skips the check's own files and flags the same text elsewhere", () => {
  const text = `const root = ${"tmpdir"}();`;
  expect(findings("scripts/check-unit-test-io.test.ts", { text })).toEqual([]);
  expect(findings("scripts/check-unit-test-io.ts", { text })).toEqual([]);
  expect(findings("scripts/other.test.ts", { text })).toEqual([
    { path: "scripts/other.test.ts", line: 1, what: "calls tmpdir()" },
  ]);
});

test("skips files under node_modules", () => {
  const text = `const root = ${"tmpdir"}();`;
  expect(findings("node_modules/pkg/x.test.ts", { text })).toEqual([]);
});

test("checks .test.mjs files and names containing e2e that are not e2e tests", () => {
  const text = `const root = ${"tmpdir"}();`;
  expect(findings("scripts/x.test.mjs", { text })).toEqual([
    { path: "scripts/x.test.mjs", line: 1, what: "calls tmpdir()" },
  ]);
  expect(findings("scripts/e2e-copy-ids.test.ts", { text })).toEqual([
    { path: "scripts/e2e-copy-ids.test.ts", line: 1, what: "calls tmpdir()" },
  ]);
});

test("main prints each finding as path:line what and returns 1", () => {
  const { io, printed } = fakeIo({
    "scripts/a.test.ts": [
      importLine({ clause: "{ readFileSync }", from: fsModule }),
      `const root = ${"tmpdir"}();`,
    ].join("\n"),
    "scripts/b.e2e.test.ts": `const root = ${"tmpdir"}();`,
    "scripts/c.mjs": `const root = ${"tmpdir"}();`,
  });
  expect(main(io)).toBe(1);
  expect(printed).toEqual(["scripts/a.test.ts:2 calls tmpdir()"]);
});

test("main returns 0 and prints nothing when clean", () => {
  const { io, printed } = fakeIo({
    "scripts/a.test.ts": importLine({ clause: "{ readFileSync, existsSync }", from: fsModule }),
    "scripts/b.e2e.test.ts": `const root = ${"tmpdir"}();`,
  });
  expect(main(io)).toBe(0);
  expect(printed).toEqual([]);
});

test("orders findings by line when a later pattern matches an earlier line", () => {
  const text = [
    importLine({ clause: "{ rm }", from: fsModule }),
    `const root = ${"tmpdir"}();`,
  ].join("\n");
  expect(findings("scripts/a.test.ts", { text })).toEqual([
    { path: "scripts/a.test.ts", line: 1, what: "imports rm from fs" },
    { path: "scripts/a.test.ts", line: 2, what: "calls tmpdir()" },
  ]);
});

test("runsAsScript is true only when argv path is the module file", () => {
  const moduleUrl = "file:///repo/scripts/check-unit-test-io.ts";
  expect(runsAsScript("/repo/scripts/check-unit-test-io.ts", { moduleUrl })).toBe(true);
  expect(runsAsScript("/repo/scripts/other.mjs", { moduleUrl })).toBe(false);
  expect(runsAsScript(undefined, { moduleUrl })).toBe(false);
});

test("entryIo gives the real io only when argv names the module", () => {
  const moduleUrl = "file:///repo/scripts/check-unit-test-io.ts";
  expect(entryIo({ argvPath: "/repo/scripts/check-unit-test-io.ts", moduleUrl })).toBe(unsafeIo);
  expect(entryIo({ argvPath: "/repo/scripts/other.mjs", moduleUrl }).listFiles()).toEqual([]);
  expect(entryIo({ argvPath: "/repo/scripts/other.mjs", moduleUrl }).readFile("scripts/x.ts")).toBe(
    "",
  );
  expect(entryIo({ argvPath: undefined, moduleUrl }).listFiles()).toEqual([]);
});
