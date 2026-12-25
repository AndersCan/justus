// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "lit-html";
import { describe, expect, test } from "vite-plus/test";
import { helpView } from "../views/help";

const ROOT = join(import.meta.dirname, "../../../..");

describe("software by others, in Help", () => {
  test("names the exact Mediabunny source and where its license is", () => {
    const version = /^ {2}mediabunny@([\d.]+):$/m.exec(readRepoFile("pnpm-lock.yaml"))?.[1];

    expect(shownText("Mediabunny").match(/https:\S+/g)).toEqual([
      "https://mozilla.org/MPL/2.0/",
      `https://registry.npmjs.org/mediabunny/-/mediabunny-${version}.tgz`,
      "https://github.com/Vanilagy/mediabunny",
    ]);
  });

  test("prints the whole license of @noble/hashes", () => {
    const text = shownText("@noble/hashes");
    const license = text.slice(text.indexOf("The MIT License"));

    expect(license.trim()).toBe(readRepoFile("node_modules/@noble/hashes/LICENSE").trim());
  });

  test("prints the Apache and MIT licenses of the Android video code", () => {
    const lines = shownText("AndroidX Media3").split("\n");
    const marks = lines.filter((line) => /END OF TERMS|2004-present|THE SOFTWARE\.$/.test(line));

    expect(marks.map((line) => line.trim())).toEqual([
      "END OF TERMS AND CONDITIONS",
      "Copyright 2004-present by the Checker Framework developers",
      "THE SOFTWARE.",
    ]);
  });

  test("prints the copyright and the license of the Figtree font", () => {
    const marks = shownText("Figtree").match(/^Copyright \d.*|^SIL OPEN FONT LICENSE.*/gm);

    expect(marks).toEqual([
      "Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree)",
      "SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007",
    ]);
  });
});

/** The text a person reads after opening the row of `name` at the end of Help. */
function shownText(name: string): string {
  const page = document.createElement("div");
  render(helpView(), page);
  const rows = [...page.querySelectorAll("[data-software] details")];
  const row = rows.find((details) => details.querySelector("summary")?.textContent?.includes(name));
  return row?.querySelector("pre")?.textContent ?? "";
}

function readRepoFile(path: string): string {
  return readFileSync(join(ROOT, path), "utf8");
}
