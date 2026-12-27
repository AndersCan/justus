import { createHash, randomBytes } from "node:crypto";
import { expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { hashFile } from "./hash-file.ts";

it.each([0, 5, 1024 * 1024, 2 * 1024 * 1024 + 7])("hashes a file of %d bytes", async (size) => {
  const bytes = randomBytes(size);
  const files = createFakeFiles();
  const path = "/file";
  files.writeFileSync(path, bytes);
  const expected = createHash("sha256").update(bytes).digest("hex");
  expect(await hashFile(path, { fs: files, createHash: () => createHash("sha256") })).toBe(
    expected,
  );
});
