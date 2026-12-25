import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createGenerator } from "unocss";
import { describe, expect, test } from "vite-plus/test";
import config from "../uno.config";

const SRC = import.meta.dirname;

describe("the app's font", () => {
  test("fonts.css names two files, and both are in the app", () => {
    const css = readFileSync(join(SRC, "fonts.css"), "utf8");
    const files = [...css.matchAll(/url\(([^)]+)\)/g)].map((match) => match[1] ?? "");

    expect(files.map((file) => existsSync(join(SRC, file)))).toEqual([true, true]);
  });

  test("font-sans is the app's stack, not the preset's system one", async () => {
    const uno = await createGenerator(config);
    const { css } = await uno.generate("font-sans", { preflights: false });

    expect(css.match(/font-family:[^;}]+/g)).toEqual(["font-family:var(--font-sans)"]);
  });
});
