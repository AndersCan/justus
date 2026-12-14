import { existsSync } from "node:fs";
import path from "node:path";
import { createFakeFiles } from "./fakes/fake-files.ts";
import { cases } from "./contracts/files.contract.ts";
import { makeCheck } from "./p2p-scenarios.ts";
import { describe, expect, it } from "vite-plus/test";

describe("fake files", () => {
  for (const c of cases) {
    it(c.name, () => {
      const fake = createFakeFiles();
      const dir = fake.mkdtempSync("/case-");
      return expect(
        c.run(
          { fs: fake, path, dir, symlink: (target, link) => fake.symlinkSync(target, link) },
          makeCheck(),
        ),
      ).resolves.toBeUndefined();
    });
  }

  it("reading a missing file throws ENOENT", () => {
    const fake = createFakeFiles();
    expect(() => fake.readFileSync("/missing.txt")).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("writing under a missing folder throws ENOENT", () => {
    const fake = createFakeFiles();
    expect(() => fake.writeFileSync("/no-such-dir/file.txt", "x")).toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
  });

  it("a file written in one fake is not visible in another", () => {
    const first = createFakeFiles();
    const second = createFakeFiles();
    first.writeFileSync("/shared.txt", "only here");
    expect(first.existsSync("/shared.txt")).toBe(true);
    expect(second.existsSync("/shared.txt")).toBe(false);
  });

  it("a write stream whose file is unlinked leaves no file behind", async () => {
    const fake = createFakeFiles();
    const stream = fake.createWriteStream("/gone.txt");
    stream.write("late bytes");
    fake.unlinkSync("/gone.txt");
    await new Promise<void>((resolve) => {
      stream.on("close", () => resolve());
      stream.end();
    });
    expect(fake.existsSync("/gone.txt")).toBe(false);
  });

  it("mkdirSync recursive on a dangling symlink throws EEXIST", () => {
    const fake = createFakeFiles();
    fake.symlinkSync("/nowhere", "/dangling");
    expect(() => fake.mkdirSync("/dangling", { recursive: true })).toThrow(
      expect.objectContaining({ code: "EEXIST" }),
    );
    expect(fake.existsSync("/nowhere")).toBe(false);
  });

  it("createReadStream yields bytes, not objects", async () => {
    const fake = createFakeFiles();
    fake.writeFileSync("/bytes.txt", "abc");
    const stream = fake.createReadStream("/bytes.txt");
    expect(stream).toHaveProperty("readableObjectMode", false);
    const firstChunk = await new Promise<unknown>((resolve) =>
      stream.once("data", (buffer) => resolve(buffer)),
    );
    expect(Buffer.isBuffer(firstChunk)).toBe(true);
  });

  it("nothing from the fake lands on the real disk", () => {
    const fake = createFakeFiles();
    const dir = fake.mkdtempSync("/nodisk-");
    fake.writeFileSync(path.join(dir, "probe.txt"), "probe");
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(path.join(dir, "probe.txt"))).toBe(false);
  });
});
