import {
  type InspectedPhoto,
  isDrawable,
  mayOpenFromOthers,
  type OriginalFacts,
} from "@justus/core";
import type { Drive, RangeStream } from "../ports/drive-store.ts";

export interface OriginalRef {
  folderId: string;
  id: string;
  /** The drive of whoever added it, and the file's path in it. */
  drive: Drive;
  path: string;
  facts: OriginalFacts;
}

export type OpenedOriginal =
  | {
      kind: "open";
      facts: OriginalFacts;
      size: number;
      /** A read under way until it ends or is destroyed, so a clear waits for it. */
      stream(): Promise<RangeStream>;
    }
  /** It failed the inspection, its size is not the one in its record, or it is of a kind or size nobody opens. */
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
  /** Rejects when the photo could not be read, which says nothing about the photo: try again later. */
  open(photo: OriginalRef, options: OpenOptions): Promise<OpenedOriginal>;
  /** True for one that failed before: Download all leaves it out, and it never counts as held. */
  isRefused(photo: OriginalRef): boolean;
  /** False for one that is refused, and for one of a kind or size nobody opens, which still counts as held. */
  isShowable(photo: OriginalRef): boolean;
}

/** No file is this long, so reading here gives the size and fetches no bytes. */
const PAST_ANY_END = Number.MAX_SAFE_INTEGER;
/** A drive that answers "timedOut" at once must not be asked without a pause. */
const RETRY_MS = 100;

/**
 * Fetches an original whole with `drive.download` while it is wanted, inspects it, then streams it from the drive.
 * No copy is made and no hash is checked. A refused file is remembered, never opened, converted or cleared.
 */
export function createOriginalOpener(deps: OriginalOpenerDeps): OriginalOpener {
  const { waitMs } = deps;
  const refused = new Set<string>();
  /** Good files that need too much memory, which only the file itself says. */
  const tooDeep = new Set<string>();

  function refuse(photo: OriginalRef): OpenedOriginal {
    refused.add(keyOf(photo));
    return { kind: "cannotOpen" };
  }

  function isShowable(photo: OriginalRef): boolean {
    const key = keyOf(photo);
    return isDrawable(photo.facts) && !refused.has(key) && !tooDeep.has(key);
  }

  return {
    isRefused: (photo) => refused.has(keyOf(photo)),
    isShowable,
    async open(photo, options) {
      const { facts } = photo;
      if (!isShowable(photo)) return { kind: "cannotOpen" };
      const fetched = await fetchWhole(photo, { ...options, waitMs });
      if (fetched === "wrongSize") return refuse(photo);
      if (fetched !== "here") return { kind: fetched };
      const inspected = await deps.inspect(photo);
      if (!inspected.ok && inspected.why === "unreadable") {
        throw new Error("the photo could not be read");
      }
      if (!inspected.ok || !isDrawable(inspected.facts)) return refuse(photo);
      if (!mayOpenFromOthers(inspected)) {
        tooDeep.add(keyOf(photo));
        return { kind: "cannotOpen" };
      }
      return {
        kind: "open",
        facts: inspected.facts,
        size: facts.bytes,
        stream: () => streamWhole(photo, { waitMs }),
      };
    },
  };
}

function keyOf(photo: OriginalRef): string {
  return `${photo.drive.key}:${photo.path}`;
}

interface WaitOptions {
  waitMs: number;
}

/** The size comes first: a file longer than its record says is not fetched at all. */
async function fetchWhole(
  photo: OriginalRef,
  options: OpenOptions & WaitOptions,
): Promise<"here" | "missing" | "unwanted" | "wrongSize"> {
  const { drive, path, facts } = photo;
  const { waitMs: timeoutMs } = options;
  while (options.isWanted()) {
    const read = await drive.readRange(path, { start: PAST_ANY_END, end: PAST_ANY_END, timeoutMs });
    if (read.kind === "missing") return "missing";
    if (read.kind === "outside") {
      if (read.size !== facts.bytes) return "wrongSize";
      const found = await drive.download(path, { timeoutMs });
      if (found === "missing") return "missing";
      if (found === "here") break;
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
  return options.isWanted() ? "here" : "unwanted";
}

async function streamWhole(photo: OriginalRef, options: WaitOptions): Promise<RangeStream> {
  const { drive, path, facts } = photo;
  const range = { start: 0, end: facts.bytes - 1, timeoutMs: options.waitMs };
  const read = await drive.readRange(path, range);
  if (read.kind !== "open") throw new Error(`the photo is ${read.kind}`);
  if (read.size === facts.bytes) return read.stream;
  read.stream.destroy();
  throw new Error("the photo changed");
}
