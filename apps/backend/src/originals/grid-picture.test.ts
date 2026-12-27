import { expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { jpeg, segment } from "../../../../packages/core/src/photos/inspect/testing-photo.ts";
import { GRID_PICTURE_BYTES, isGridPicture } from "./grid-picture.ts";

const filler = Array.from({ length: 9 }, () => segment(0xef, new Uint8Array(60 * 1024)));

it.each([
  { picture: "a small JPEG", bytes: jpeg({ width: 1_024, height: 768 }), isGood: true },
  { picture: "a JPEG with a long side", bytes: jpeg({ width: 10, height: 1_025 }), isGood: false },
  { picture: "a heavy JPEG", bytes: jpeg({ width: 9, height: 9, extra: filler }), isGood: false },
  { picture: "something else", bytes: new Uint8Array(400), isGood: false },
])("says $isGood to $picture", async ({ bytes, isGood }) => {
  const files = createFakeFiles();
  const path = "/picture.jpg";
  files.writeFileSync(path, bytes);
  expect(await isGridPicture(files, { path })).toBe(isGood);
});

it("counts a JPEG above the limit as heavy", () => {
  expect(jpeg({ width: 9, height: 9, extra: filler }).length).toBeGreaterThan(GRID_PICTURE_BYTES);
});
