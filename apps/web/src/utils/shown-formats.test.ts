import { expect, test } from "vite-plus/test";
import { readShownFormats } from "./shown-formats";

test("only the formats whose sample draws are told", async () => {
  const formats = await readShownFormats((sample) => Promise.resolve(sample.type !== "image/heic"));
  expect(formats).toEqual(["jpeg", "png", "webp"]);
});

test("every sample starts as its format does", async () => {
  const starts: Record<string, string> = {};
  await readShownFormats(async (sample) => {
    const head = new Uint8Array(await sample.slice(0, 12).arrayBuffer());
    starts[sample.type] = String.fromCharCode(...head);
    return true;
  });
  expect(starts["image/jpeg"].startsWith("ÿØÿ")).toBe(true);
  expect(starts["image/png"].slice(1, 4)).toBe("PNG");
  expect(starts["image/webp"].slice(8)).toBe("WEBP");
  expect(starts["image/heic"].slice(4, 8)).toBe("ftyp");
});
