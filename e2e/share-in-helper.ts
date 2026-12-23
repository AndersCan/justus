import { copyFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { extname, join, resolve } from "node:path";

/** Stands in for the JPEG copies a host encodes. */
const COPY = resolve("e2e/fixtures/share-in/share-a.jpg");

type SharedFile = { path: string; name: string };

/**
 * Writes a shared-photos batch into a worklet's inbox the way a host does: into a
 * dot-prefixed temp dir, `batch.json` last, then a rename. Each photo has its display and
 * thumb copies, as a host always writes them: one without is refused. Dispatch
 * `justus:shared` afterwards.
 */
export function writeSharedBatch(cacheDir: string, files: SharedFile[]): { id: string } {
  const id = randomUUID();
  const root = join(cacheDir, "shared-in");
  const tmp = join(root, `.tmp-${id}`);
  mkdirSync(tmp, { recursive: true });
  const items = files.map((f, i) => {
    const file = `${i}${extname(f.path).toLowerCase()}`;
    const display = `copy-${i}-display.jpg`;
    const thumb = `copy-${i}-thumb.jpg`;
    copyFileSync(f.path, join(tmp, file));
    for (const copy of [display, thumb]) copyFileSync(COPY, join(tmp, copy));
    return { file, name: f.name, display, thumb };
  });
  const manifest = { version: 1, id, receivedAt: new Date().toISOString(), items };
  writeFileSync(join(tmp, "batch.json"), JSON.stringify(manifest));
  renameSync(tmp, join(root, id));
  return { id };
}
