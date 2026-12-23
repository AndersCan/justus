import { EncoderError } from "../encoder-error";
import { ROOT_FOLDER } from "./session-folder";

/** Workers have this in every target browser; the page type list leaves it out. */
interface SyncFile {
  write(data: Uint8Array, options: { at: number }): number;
  read(target: Uint8Array, options: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

declare global {
  interface FileSystemFileHandle {
    createSyncAccessHandle(): Promise<SyncFile>;
  }
}

export interface StorageEstimateLike {
  quota?: number;
  usage?: number;
}

/** Matches the writer the shrink job takes. Writes are synchronous (sync access handle). */
export interface OutputWriter {
  write(data: Uint8Array, position: number): void;
  read(position: number, length: number): Uint8Array;
  truncate(size: number): void;
  close(): void;
}

export interface OutputStoreOptions {
  getRoot: () => Promise<FileSystemDirectoryHandle>;
  sessionId: string;
  estimate: () => Promise<StorageEstimateLike>;
}

export interface OutputStore {
  /** A path relative to the storage root, e.g. `video-work/<session>/<id>/video.mp4`. */
  pathOf(id: string, fileName: string): string;
  openWriter(path: string): Promise<OutputWriter>;
  /** Reads the blob whole, so it is for a poster. A video goes through `openWriter`, piece by piece. */
  writeBlob(path: string, blob: Blob): Promise<void>;
  readFile(path: string): Promise<File>;
  /** Removes every file of one id. Safe to call when nothing is there. */
  remove(id: string): Promise<void>;
  /** Undefined when the browser does not say. */
  freeBytes(): Promise<number | undefined>;
}

export function createOutputStore(options: OutputStoreOptions): OutputStore {
  return {
    pathOf: (id, fileName) => [ROOT_FOLDER, options.sessionId, id, fileName].join("/"),
    openWriter: (path) => openWriter(options.getRoot, path),
    writeBlob: (path, blob) => writeBlob(options.getRoot, path, blob),
    readFile: (path) => readStagedFile({ getRoot: options.getRoot, path }),
    remove: (id) => removeFolder(options.getRoot, [ROOT_FOLDER, options.sessionId, id]),
    freeBytes: () => freeBytes(options.estimate),
  };
}

/** Opens a staged file for the main thread, where the sync access handle is not available. */
export async function readStagedFile(options: {
  getRoot: () => Promise<FileSystemDirectoryHandle>;
  path: string;
}): Promise<File> {
  const segments = options.path.split("/");
  const name = segments.pop() ?? "";
  const folder = await directoryAt(options.getRoot, segments, { create: false });
  const handle = await folder.getFileHandle(name, { create: false });
  return handle.getFile();
}

async function openWriter(
  getRoot: OutputStoreOptions["getRoot"],
  path: string,
): Promise<OutputWriter> {
  const segments = path.split("/");
  const name = segments.pop() ?? "";
  const folder = await directoryAt(getRoot, segments, { create: true });
  const fileHandle = await folder.getFileHandle(name, { create: true });
  const access = await fileHandle.createSyncAccessHandle();
  access.truncate(0);
  let closed = false;
  return {
    write(data, position) {
      writeAll(access, data, position);
    },
    read(position, length) {
      const target = new Uint8Array(length);
      return target.subarray(0, access.read(target, { at: position }));
    },
    truncate(size) {
      access.truncate(size);
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        access.flush();
      } finally {
        // A file left open can be neither removed nor written again.
        access.close();
      }
    },
  };
}

/** A sync write may store fewer bytes than asked, so keep going until all are stored. */
function writeAll(access: SyncFile, data: Uint8Array, position: number): void {
  let written = 0;
  while (written < data.byteLength) {
    const count = storePiece(access, { data: data.subarray(written), at: position + written });
    if (count <= 0) {
      throw new EncoderError("no-space", "storage stored no bytes");
    }
    written += count;
  }
}

function storePiece(access: SyncFile, piece: { data: Uint8Array; at: number }): number {
  try {
    return access.write(piece.data, { at: piece.at });
  } catch (error) {
    throw hasName(error, "QuotaExceededError") ? new EncoderError("no-space") : error;
  }
}

async function writeBlob(
  getRoot: OutputStoreOptions["getRoot"],
  path: string,
  blob: Blob,
): Promise<void> {
  const writer = await openWriter(getRoot, path);
  try {
    writer.write(new Uint8Array(await blob.arrayBuffer()), 0);
  } finally {
    writer.close();
  }
}

async function removeFolder(
  getRoot: OutputStoreOptions["getRoot"],
  segments: string[],
): Promise<void> {
  const parentSegments = segments.slice(0, -1);
  const name = segments[segments.length - 1] ?? "";
  const root = await getRoot().catch(() => undefined);
  if (!root) {
    // Storage is closed, as in some private windows, so nothing was ever stored.
    return;
  }
  try {
    const parent = await directoryAt(async () => root, parentSegments, { create: false });
    await parent.removeEntry(name, { recursive: true });
  } catch (error) {
    if (!hasName(error, "NotFoundError")) throw error;
  }
}

async function freeBytes(estimate: OutputStoreOptions["estimate"]): Promise<number | undefined> {
  try {
    const estimated = await estimate();
    if (estimated.quota === undefined || estimated.usage === undefined) return undefined;
    return Math.max(0, estimated.quota - estimated.usage);
  } catch {
    return undefined;
  }
}

async function directoryAt(
  getRoot: OutputStoreOptions["getRoot"],
  segments: string[],
  options: { create: boolean },
): Promise<FileSystemDirectoryHandle> {
  let current = await getRoot();
  for (const segment of segments) {
    current = await current.getDirectoryHandle(segment, { create: options.create });
  }
  return current;
}

export function hasName(error: unknown, name: string): boolean {
  return typeof error === "object" && error !== null && "name" in error && error.name === name;
}
