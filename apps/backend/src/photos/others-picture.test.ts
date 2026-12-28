import { expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { jpeg, png, segment } from "../../../../packages/core/src/photos/inspect/testing-photo.ts";
import { checkPicture, checkPictureFile, PICTURE_LIMITS } from "./others-picture.ts";

const { profile, grid, full, camera } = PICTURE_LIMITS;
const filler = Array.from({ length: 9 }, () => segment(0xef, new Uint8Array(60 * 1024)));

it.each([
  { picture: "a grid picture", limit: grid, bytes: jpeg({ width: 1_024, height: 768 }) },
  { picture: "a profile picture", limit: profile, bytes: jpeg({ width: 256, height: 256 }) },
  { picture: "a full photo", limit: full, bytes: jpeg({ width: 2_560, height: 2_560 }) },
  { picture: "a camera's JPEG", limit: camera, bytes: jpeg({ width: 8_192, height: 6_144 }) },
  { picture: "a camera's PNG", limit: camera, bytes: png({ width: 1_440, height: 3_200 }) },
])("takes $picture", async ({ bytes, limit }) => {
  const files = createFakeFiles();
  const path = "/picture.jpg";
  files.writeFileSync(path, bytes);
  expect(await checkPictureFile(files, { path, limit })).toBe("good");
});

it.each([
  { picture: "a long side", limit: grid, bytes: jpeg({ width: 10, height: 1_025 }) },
  { picture: "many bytes", limit: grid, bytes: jpeg({ width: 9, height: 9, extra: filler }) },
  { picture: "no picture", limit: grid, bytes: new Uint8Array(400) },
  { picture: "a PNG for a JPEG", limit: full, bytes: png({ width: 9, height: 9 }) },
  { picture: "a huge full photo", limit: full, bytes: jpeg({ width: 4_097, height: 9 }) },
  { picture: "a huge camera file", limit: camera, bytes: png({ width: 12_000, height: 12_000 }) },
  { picture: "a kind nobody can measure", limit: camera, bytes: Buffer.from("GIF89a\0\0\0\0") },
])("refuses $picture", async ({ bytes, limit }) => {
  const files = createFakeFiles();
  const path = "/picture.jpg";
  files.writeFileSync(path, bytes);
  expect(await checkPictureFile(files, { path, limit })).toBe("refused");
});

it("says nothing about a picture it could not read", async () => {
  function failing(): Promise<Uint8Array> {
    return Promise.reject(new Error("disk"));
  }
  expect(await checkPicture(failing, { size: 500, limit: grid })).toBe("unread");
});

it("counts a JPEG above the limit as heavy", () => {
  expect(jpeg({ width: 9, height: 9, extra: filler }).length).toBeGreaterThan(grid.bytes);
});
