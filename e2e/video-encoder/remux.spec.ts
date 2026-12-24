import { statSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { clip } from "./clips.ts";
import { shrinkFile } from "./encoder-page.ts";
import { errorOf, expectDelivery, expectNoSecrets, expectUpright, outcome } from "./delivery.ts";
import { frameTimes, holdsText } from "./probe-file.ts";

test.beforeEach(async ({ page }) => {
  await page.goto("/");
});

for (const name of ["corners", "turned-90", "tagged", "silent"]) {
  test(`remux ${name}`, async ({ page }) => {
    const source = clip(`${name}.mp4` as never);
    const out = await shrinkFile(page, {
      file: source,
      name: `remux-${name}`,
      args: { mode: "remux" },
    });
    expectDelivery(out, { remux: true });
    // The app turns down a copy that is larger than its source.
    expect(statSync(out.video).size).toBeLessThanOrEqual(statSync(source).size);
    expect(frameTimes(out.video)).toHaveLength(frameTimes(source).length);
    expectUpright(out, name === "turned-90" ? 90 : 0);
    expectNoSecrets(out, holdsText);
    // The source encoder writes its settings as text between the pictures.
    expect(holdsText(source, "x264 - core")).toBe(true);
    expect(holdsText(out.video, "x264 - core")).toBe(false);
  });
}

for (const [label, file] of [
  ["trimmed", clip("trimmed.mp4")],
  ["odd", clip("odd.webm")],
] as const) {
  test(`remux refuses ${label}`, async ({ page }) => {
    const out = await outcome(page, { file, name: `remux-${label}`, args: { mode: "remux" } });
    expect(errorOf(out)).toBe("unsupported-source");
  });
}
