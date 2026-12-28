import { expect, test } from "vite-plus/test";
import {
  bumpNamesIn,
  checkBumps,
  report,
  reportWeb,
  userBumpGaps,
  webVisibilityGap,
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

test("a web bump with no [user] line and no Not visible line is a web gap", () => {
  expect(webVisibilityGap([web("Internal refactor.")])).toBe(true);
});

test("a web bump with a [user] line passes the web check", () => {
  expect(webVisibilityGap([web("[user]: Hello.")])).toBe(false);
});

test("a web bump with a Not visible line passes the web check", () => {
  expect(webVisibilityGap([web("Not visible: only the build script changed.")])).toBe(false);
});

test("a Not visible line with no reason is not accepted", () => {
  expect(webVisibilityGap([web("Not visible:")])).toBe(true);
});

test("a Not visible line whose reason is on the next line is not accepted", () => {
  expect(webVisibilityGap([web("Not visible:\nInternal refactor.")])).toBe(true);
  expect(webVisibilityGap([web("Not visible:\n\nInternal refactor.")])).toBe(true);
});

test("a PR with no web bump is not a web gap", () => {
  expect(webVisibilityGap([android("Plain note.")])).toBe(false);
  expect(webVisibilityGap([])).toBe(false);
});

test("a web gap fails with exit 1 and names the fix", () => {
  const logs: string[] = [];
  const errs: string[] = [];
  expect(reportWeb(true, { log: (l) => logs.push(l), err: (l) => errs.push(l) })).toBe(1);
  expect(logs).toEqual([]);
  expect(errs).toEqual([
    `FAIL  a bump names @justus/web, but no bump has a [user]: line or a "Not visible: <why>" line.`,
    `Add one: a [user]: line for the phone, or "Not visible: <why>" saying why people will not notice.`,
  ]);
  expect(reportWeb(false, { log: () => {}, err: () => {} })).toBe(0);
});

const quiet = { log: () => {}, err: () => {} };

function userOnly(text: string) {
  return { name: ".bumpy/e.md", text: `---\n"@justus/mantaq": patch\n---\n\n${text}\n` };
}

test("web alone fails the combined check with exit 1", () => {
  expect(checkBumps([web("Internal refactor.")], quiet)).toBe(1);
});

test("a [user] gap alone fails the combined check with exit 1", () => {
  expect(checkBumps([userOnly("[user]: Hi.")], quiet)).toBe(1);
});

test("both gaps fail the combined check with exit 1", () => {
  expect(checkBumps([web("Internal refactor."), userOnly("[user]: Hi.")], quiet)).toBe(1);
});

test("no gap in either check passes the combined check with exit 0", () => {
  expect(checkBumps([web("[user]: Hello."), android("Plain note.")], quiet)).toBe(0);
  expect(checkBumps([], quiet)).toBe(0);
});
