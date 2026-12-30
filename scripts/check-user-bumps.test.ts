import { expect, test } from "vite-plus/test";
import {
  bumpNamesIn,
  checkBumps,
  report,
  userBumpGaps,
  bumpDiffArgs,
  webVisibilityGaps,
} from "./check-user-bumps.ts";

function web(text: string) {
  return { name: ".bumpy/a.md", text: `---\n"@justus/web": patch\n---\n\n${text}\n` };
}

function android(text: string) {
  return { name: ".bumpy/b.md", text: `---\n"@justus/android": patch\n---\n\n${text}\n` };
}

test("a [user] line with no android bump in the PR is a gap", () => {
  expect(userBumpGaps([web("[user]: Hello.")])).toEqual([".bumpy/a.md"]);
});

test("an android bump in another bump file of the PR covers the [user] line", () => {
  expect(userBumpGaps([web("[user]: Hello."), android("Plain note.")])).toEqual([]);
});

test("an android bump in the same file covers the [user] line", () => {
  const same = {
    name: ".bumpy/c.md",
    text: '---\n"@justus/web": patch\n"@justus/android": patch\n---\n\n[user]: Hello.\n',
  };
  expect(userBumpGaps([same])).toEqual([]);
});

test("bumps without a [user] line are not gaps", () => {
  expect(userBumpGaps([web("Internal refactor.")])).toEqual([]);
  expect(userBumpGaps([])).toEqual([]);
});

test("a [user] mention mid-line or indented is not a [user] line", () => {
  expect(userBumpGaps([web("Shown as [user]: in notes.")])).toEqual([]);
  expect(userBumpGaps([web("  [user]: indented.")])).toEqual([]);
});

test("only the bump files with [user] lines are named", () => {
  const plain = { name: ".bumpy/d.md", text: '---\n"@justus/web": patch\n---\n\nNo user.\n' };
  expect(userBumpGaps([plain, web("[user]: Hi.")])).toEqual([".bumpy/a.md"]);
});

test("only changed .md bump files are read, never the README or other files", () => {
  expect(bumpNamesIn(".bumpy/a.md\n.bumpy/README.md\n.bumpy/_config.json\n.bumpy/b.md\n")).toEqual([
    ".bumpy/a.md",
    ".bumpy/b.md",
  ]);
  expect(bumpNamesIn("")).toEqual([]);
});

test("a gap fails with exit 1 and names the bump files and the android fix", () => {
  const logs: string[] = [];
  const errs: string[] = [];
  expect(
    report(
      [".bumpy/a.md"],
      (l) => logs.push(l),
      (l) => errs.push(l),
    ),
  ).toBe(1);
  expect(logs).toEqual([]);
  expect(errs[0]).toContain(".bumpy/a.md");
  expect(errs[0]).toContain("FAIL");
  expect(errs[1]).toContain("@justus/android");
});

test("no gap passes with exit 0 and prints ok", () => {
  const logs: string[] = [];
  const errs: string[] = [];
  expect(
    report(
      [],
      (l) => logs.push(l),
      (l) => errs.push(l),
    ),
  ).toBe(0);
  expect(logs).toEqual(["ok    no [user] bump without a @justus/android bump"]);
  expect(errs).toEqual([]);
});

const quiet = { log: () => {}, err: () => {} };

function failures(bumps: ReturnType<typeof web>[]) {
  const errs: string[] = [];
  const code = checkBumps(bumps, { log: () => {}, err: (line) => errs.push(line) });
  return { code, errs };
}

test("the bump diff reads renamed bumps as added", () => {
  expect(bumpDiffArgs("origin/main")).toContain("--no-renames");
});

test("the web failure names the bump file and the exact line to add", () => {
  const { code, errs } = failures([web("Internal refactor.")]);
  expect(code).toBe(1);
  expect(errs[0]).toContain(".bumpy/a.md");
  expect(errs[1]).toContain("Not visible: <reason");
});

test("a Not visible line in a bump that does not name @justus/web does not count", () => {
  const { code } = failures([
    web("Internal refactor."),
    android("Not visible: only the app changed."),
  ]);
  expect(code).toBe(1);
});

test("a single-quoted @justus/web bump is a web bump", () => {
  const single = {
    name: ".bumpy/s.md",
    text: "---\n'@justus/web': patch\n---\n\nInternal refactor.\n",
  };
  expect(webVisibilityGaps([single])).toEqual([".bumpy/s.md"]);
});

test("a @justus/web bump of type none is not a web bump", () => {
  const none = {
    name: ".bumpy/n.md",
    text: '---\n"@justus/web": none\n---\n\nInternal refactor.\n',
  };
  expect(checkBumps([none], quiet)).toBe(0);
});

test("CRLF bump files: a Not visible line with a reason passes, a bare one fails", () => {
  const crlf = (body: string) => ({
    name: ".bumpy/c.md",
    text: `---\r\n"@justus/web": patch\r\n---\r\n\r\n${body}\r\n`,
  });
  expect(checkBumps([crlf("Not visible: only the build script changed.")], quiet)).toBe(0);
  expect(checkBumps([crlf("Not visible:")], quiet)).toBe(1);
});

test("web alone fails; a [user] line or a Not visible line with a reason passes", () => {
  expect(checkBumps([web("Internal refactor.")], quiet)).toBe(1);
  expect(checkBumps([web("[user]: Hello."), android("Plain note.")], quiet)).toBe(0);
  expect(checkBumps([web("Not visible: only the build script changed.")], quiet)).toBe(0);
  expect(checkBumps([web("Not visible:\nInternal refactor.")], quiet)).toBe(1);
  expect(checkBumps([android("Plain note.")], quiet)).toBe(0);
});
