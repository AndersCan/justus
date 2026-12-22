import { expect, test } from "@playwright/test";
import { clip } from "./clips.ts";
import { shrinkFile } from "./encoder-page.ts";
import { errorOf, expectDelivery, expectNoSecrets, expectUpright, outcome } from "./delivery.ts";
import { frameTimes, holdsText, probeFile } from "./probe-file.ts";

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
    expect(frameTimes(out.video)).toHaveLength(frameTimes(source).length);
    expectUpright(out, name === "turned-90" ? 90 : 0);
    expectNoSecrets(out, holdsText);
    if (name === "turned-90") {
      const v = probeFile(out.video).streams.find((s) => s.codec_type === "video");
      expect((v?.height ?? 0) > (v?.width ?? 0)).toBe(true);
    }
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
