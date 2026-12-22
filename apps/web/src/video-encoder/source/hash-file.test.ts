import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { hashBlob } from "./hash-file";

const SLICE_BYTES = 4 * 1024 * 1024;

function pattern(length: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, index) => index % 251);
}

function nodeSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

describe("hashBlob", () => {
  it("hashes an empty blob", async () => {
    expect(await hashBlob(new Blob([]))).toBe(nodeSha256(new Uint8Array()));
  });

  it("hashes a single byte", async () => {
    const bytes = Uint8Array.of(0x61);
    expect(await hashBlob(new Blob([bytes]))).toBe(nodeSha256(bytes));
  });

  it("hashes a blob spanning more than two slices", async () => {
    const bytes = pattern(2 * SLICE_BYTES + 5 * 1024 * 1024 + 7);
    expect(await hashBlob(new Blob([bytes]))).toBe(nodeSha256(bytes));
  });
});
