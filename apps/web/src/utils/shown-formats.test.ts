import { expect, test } from "vite-plus/test";
import { readShownFormats } from "./shown-formats";

test("only the formats whose sample draws are told", async () => {
  const formats = await readShownFormats((url) =>
    Promise.resolve(!url.startsWith("data:image/heic")),
  );
  expect(formats).toEqual(["jpeg", "png", "webp"]);
});

test("every sample is inside its address, which the page may load, and starts as its format does", async () => {
  const starts: Record<string, string> = {};
  await readShownFormats((url) => {
    const [head, base64] = url.split(";base64,");
    starts[head] = atob(base64).slice(0, 12);
    return Promise.resolve(true);
  });
  expect(starts["data:image/jpeg"].startsWith("ÿØÿ")).toBe(true);
  expect(starts["data:image/png"].slice(1, 4)).toBe("PNG");
  expect(starts["data:image/webp"].slice(8)).toBe("WEBP");
  expect(starts["data:image/heic"].slice(4, 8)).toBe("ftyp");
});
