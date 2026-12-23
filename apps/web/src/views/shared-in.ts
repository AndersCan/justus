import type { SharedBatch } from "@justus/core";
import { gateway } from "../gateway";
import { skippedText } from "./photo-picker";
import { toast } from "./toast";

/** Photos other apps shared to Justus wait in the inbox. Lists them at start and on every
 * `justus:shared` nudge from the host, handing each successful list (empty ones too) to `onList`. A nudge during a list runs one more list after it. */
export function listenForSharedPhotos(onList: (batches: SharedBatch[]) => void): void {
  let running = false;
  let again = false;
  /** Batches whose skipped photos were already toasted. */
  const told = new Set<string>();

  async function list(): Promise<void> {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        const [error, result] = await gateway.sharedIn.list();
        if (error || !result) {
          console.warn("justus:share-in.list-failed", error?.message ?? "unknown");
          continue;
        }
        for (const batch of result.batches) {
          if ((batch.skipped ?? 0) < 1 || told.has(batch.id)) continue;
          told.add(batch.id);
          toast(skippedText(batch.skipped ?? 0));
        }
        onList(result.batches);
      } while (again);
    } finally {
      running = false;
    }
  }

  window.addEventListener("justus:shared", () => void list());
  void list();
}
