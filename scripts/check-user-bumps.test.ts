import { expect, test } from "vite-plus/test";
import { userBumpGaps } from "./check-user-bumps.ts";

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
