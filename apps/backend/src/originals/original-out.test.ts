import { join } from "node:path";
import { Readable } from "node:stream";
import { expect, it } from "vite-plus/test";
import { createFakeFiles } from "../../test/fakes/fake-files.ts";
import { photoOf } from "../../test/originals-files.ts";
import type { Drive, RangeStream } from "../ports/drive-store.ts";
import { copyOriginalOut } from "./original-out.ts";

const BYTES = photoOf(1, 1);

interface TryOptions {
  canTakeOff: boolean;
  /** The share is stopped while the other phones are asked who has the photo. */
  isStopped?: boolean;
}

/** Copies out a photo that was cleared from this phone, and says what was done in which order. */
async function copyCleared({ canTakeOff, isStopped = false }: TryOptions) {
  const steps: string[] = [];
  let isCancelled = false;
  const drive = {
    key: "ada",
    wholeHere: async () => "notHere",
    async heldByPeer() {
      isCancelled = isStopped;
      return "yes";
    },
    async readRange() {
      steps.push("read");
      const stream = Readable.from([BYTES]) as unknown as RangeStream;
      return { kind: "open", size: BYTES.length, metadata: {}, start: 0, end: 0, stream };
    },
  } as unknown as Drive;
  const fs = createFakeFiles();
  fs.mkdirSync("/out");
  const facts = { v: 1, format: "jpeg", bytes: BYTES.length, hdr: "no" } as const;
  const photo = { folderId: "trip", id: "beach", drive, path: "/photos/beach.jpg", facts };
  const out = await copyOriginalOut(
    { ...photo, addedAt: 5, isMine: false },
    {
      folder: "/out",
      hasRoom: () => true,
      isCancelled: () => isCancelled,
      takeOffList() {
        steps.push("take off list");
        return canTakeOff;
      },
      onFetched: () => void steps.push("fetched"),
      async writeFile(source, to) {
        const pieces: Uint8Array[] = [];
        for await (const piece of source) pieces.push(piece);
        fs.writeFileSync(to, Buffer.concat(pieces));
        return Buffer.concat(pieces).length;
      },
      digest: () => "0123456789abcdef",
      fs,
      path: { join },
    },
  );
  return { out, steps, files: fs.readdirSync("/out") };
}

it("takes a cleared photo off the list before it fetches it, so it stays", async () => {
  const { out, steps } = await copyCleared({ canTakeOff: true });
  expect(out.kind).toBe("copied");
  expect(steps).toEqual(["take off list", "read", "fetched"]);
});

it("fetches nothing that stays on the list", async () => {
  const { out, steps, files } = await copyCleared({ canTakeOff: false });
  expect(out).toEqual({ kind: "failed", reason: "being cleared" });
  expect([steps, files]).toEqual([["take off list"], []]);
});

it("leaves a photo cleared when the share is stopped while the holders are asked", async () => {
  const { out, steps } = await copyCleared({ canTakeOff: true, isStopped: true });
  expect(out).toEqual({ kind: "failed", reason: "cancelled" });
  expect(steps).toEqual([]);
});
