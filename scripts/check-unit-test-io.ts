import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WRITE_NAMES = new Set([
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
]);

const LINE_PATTERNS = [
  { pattern: /["'](?:node:)?child_process["']/, what: "imports child_process" },
  { pattern: /\btmpdir\(/, what: "calls tmpdir()" },
  { pattern: /\bhomedir\(/, what: "calls homedir()" },
  { pattern: /\bmakeTmpDir\(/, what: "calls makeTmpDir()" },
];

const SELF = /^scripts\/check-unit-test-io\./;

const FS_IMPORT = /\bimport\s+([^;]*?)\s+from\s+["'](?:node:)?(fs(?:\/promises)?)["']/g;

const FS_REQUIRE = /\{([^}]*)\}\s*=\s*require\(\s*["'](?:node:)?(fs(?:\/promises)?)["']\s*\)/g;

/** Unit tests: *.test.{ts,mts,js,mjs,tsx}, outside e2e files, e2e folders and node_modules. */
export function isUnitTestFile(file: string): boolean {
  const isTestName = /\.test\.(?:ts|mts|js|mjs|tsx)$/.test(file);
  const inNodeModules = file.includes("node_modules/");
  const isE2eName = /\.e2e\.test\./.test(file);
  const inE2eFolder = file.startsWith("e2e/") || file.includes("/e2e/");
  return isTestName && !inNodeModules && !isE2eName && !inE2eFolder;
}

interface LineAtOptions {
  offset: number;
}

/**
 * @returns 1-based line number of the offset
 */
function lineAt(text: string, options: LineAtOptions): number {
  return text.slice(0, options.offset).split("\n").length;
}

function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  const lineComment = trimmed.startsWith("//");
  const blockComment = trimmed.startsWith("*") || trimmed.startsWith("/*");
  return lineComment || blockComment;
}

function importedName(spec: string): string {
  const trimmed = spec.trim().replace(/^type\s+/, "");
  return trimmed.split(/\s+as\s+/)[0];
}

interface Finding {
  line: number;
  what: string;
}

interface SpecFindingsOptions {
  match: RegExpExecArray;
  braces: string[];
}

/**
 * @returns findings for banned names in the braces
 */
function specFindings(text: string, options: SpecFindingsOptions): Finding[] {
  const { match, braces } = options;
  const found: Finding[] = [];
  const namesStart = match.index + match[0].indexOf(braces[0]) + 1;
  for (const spec of braces[1].matchAll(/[^,]+/g)) {
    const imported = importedName(spec[0]);
    if (!WRITE_NAMES.has(imported)) continue;
    const specStart = namesStart + spec.index + spec[0].search(/\S/);
    found.push({
      line: lineAt(text, { offset: specStart }),
      what: `imports ${imported} from ${match[2]}`,
    });
  }
  return found;
}

interface ImportFindingsOptions {
  match: RegExpExecArray;
}

/**
 * @returns findings for one import statement
 */
function importFindings(text: string, options: ImportFindingsOptions): Finding[] {
  const { match } = options;
  const found: Finding[] = [];
  const clause = match[1].replace(/^type\s+/, "");
  const braces = /\{([\s\S]*?)\}/.exec(clause);
  const rest = braces ? clause.replace(braces[0], "").replace(/,/g, "").trim() : clause.trim();
  if (rest !== "") {
    found.push({
      line: lineAt(text, { offset: match.index }),
      what: `imports the whole ${match[2]} module`,
    });
  }
  if (braces) found.push(...specFindings(text, { match, braces }));
  return found;
}

function fsImportFindings(text: string): Finding[] {
  const found: Finding[] = [];
  for (const match of text.matchAll(FS_IMPORT)) {
    found.push(...importFindings(text, { match }));
  }
  return found;
}

function requireFsFindings(text: string): Finding[] {
  const found: Finding[] = [];
  for (const match of text.matchAll(FS_REQUIRE)) {
    found.push(...specFindings(text, { match, braces: [match[0], match[1]] }));
  }
  return found;
}

function linePatternFindings(text: string): Finding[] {
  const found: Finding[] = [];
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index++) {
    if (isCommentLine(lines[index])) continue;
    for (const { pattern, what } of LINE_PATTERNS) {
      if (pattern.test(lines[index])) found.push({ line: index + 1, what });
    }
  }
  return found;
}

function uniqueHits(text: string): Finding[] {
  const all = [...linePatternFindings(text), ...fsImportFindings(text), ...requireFsFindings(text)];
  all.sort((a, b) => a.line - b.line);
  const seen = new Set<string>();
  const unique: Finding[] = [];
  for (const hit of all) {
    const key = `${hit.line} ${hit.what}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(hit);
  }
  return unique;
}

/** Findings in unit test files only, as { path, line, what }, in file order then line order. */
interface SourceFile {
  path: string;
  text: string;
}

interface UnitTestFinding extends Finding {
  path: string;
}

export function unitTestIoFindings(files: SourceFile[]): UnitTestFinding[] {
  const findings: UnitTestFinding[] = [];
  for (const file of files) {
    if (!isUnitTestFile(file.path) || SELF.test(file.path)) continue;
    for (const hit of uniqueHits(file.text)) {
      findings.push({ path: file.path, line: hit.line, what: hit.what });
    }
  }
  return findings;
}

function repoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

interface Io {
  listFiles(): string[];
  readFile(file: string): string;
  print(line: string): void;
  exit?(code: number): void;
}

export const unsafeIo: Io = {
  listFiles() {
    return execFileSync("git", ["ls-files"], { cwd: repoRoot(), encoding: "utf8" }).split("\n");
  },
  readFile(file) {
    return fs.readFileSync(path.join(repoRoot(), file), "utf8");
  },
  print(line) {
    console.log(line);
  },
  exit(code) {
    process.exitCode = code;
  },
};

interface RunsAsScriptOptions {
  moduleUrl: string;
}

/**
 * True when the script at argvPath is the module named by options.moduleUrl, i.e. it was run directly.
 */
export function runsAsScript(argvPath: string | undefined, options: RunsAsScriptOptions): boolean {
  return argvPath === fileURLToPath(options.moduleUrl);
}

const silentIo: Io = {
  listFiles: () => [],
  readFile: () => "",
  print: () => {},
};

interface EntryIoOptions {
  argvPath: string | undefined;
  moduleUrl: string;
}

/**
 * The io for a run: the real one when run directly, otherwise one that lists no files.
 */
export function entryIo(options: EntryIoOptions): Io {
  return runsAsScript(options.argvPath, options) ? unsafeIo : silentIo;
}

/** Prints each finding as `path:line what`, sets the exit code through io.exit, and returns it. */
export function main(
  io: Io = entryIo({ argvPath: process.argv[1], moduleUrl: import.meta.url }),
): number {
  const files: SourceFile[] = [];
  for (const file of io.listFiles()) {
    if (isUnitTestFile(file)) files.push({ path: file, text: io.readFile(file) });
  }
  const findings = unitTestIoFindings(files);
  for (const finding of findings) io.print(`${finding.path}:${finding.line} ${finding.what}`);
  const code = findings.length > 0 ? 1 : 0;
  if (io.exit !== undefined) io.exit(code);
  return code;
}

main();
