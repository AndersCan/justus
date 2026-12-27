import type { InspectedPhoto, OriginalFacts } from "@justus/core";
import type { ByteStream, Drive } from "../ports/drive-store.ts";

export interface OriginalRef {
  folderId: string;
  id: string;
  /** The drive of whoever added it, and the file's path in it. */
  drive: Drive;
  path: string;
  facts: OriginalFacts;
}

export type OpenedOriginal =
  | { kind: "open"; facts: OriginalFacts; size: number; stream(): ByteStream }
  /** It failed the inspection, or its size is not the one in its record. */
  | { kind: "cannotOpen" }
  | { kind: "missing" }
  /** Nobody waits for it any more. */
  | { kind: "unwanted" };

export interface OriginalOpenerDeps {
  inspect(ref: OriginalRef): Promise<InspectedPhoto>;
  /** One wait for the next part; asked again while somebody wants the photo. */
  waitMs: number;
}

export interface OpenOptions {
  isWanted(): boolean;
}

export interface OriginalOpener {
  open(photo: OriginalRef, options: OpenOptions): Promise<OpenedOriginal>;
  /** True for one that failed before: Download all leaves it out, and it never counts as held. */
  isRefused(photo: OriginalRef): boolean;
}

/**
 * Fetches an original whole with `drive.download` while it is wanted, inspects it, then streams it from the drive.
 * No copy is made and no hash is checked. A refused file is remembered, never opened, converted or cleared.
 */
export function createOriginalOpener(_deps: OriginalOpenerDeps): OriginalOpener {
  throw new Error("not built yet");
}
