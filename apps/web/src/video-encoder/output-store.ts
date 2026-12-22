/** Files of one encoder session live in a folder named after the session, in app storage. */
const ROOT_FOLDER = "video-work";

export interface StorageEstimateLike {
  quota?: number;
  usage?: number;
}

/** Holds a named lock until the release function is called. Undefined when `wait` is false and it is taken. */
export interface LockPort {
  acquire(name: string, options: { wait: boolean }): Promise<(() => void) | undefined>;
}

/** Matches the writer the shrink job takes. Writes are synchronous (sync access handle). */
export interface OutputWriter {
  write(data: Uint8Array, position: number): void;
  close(): void;
}

export interface OutputStoreOptions {
  getRoot: () => Promise<FileSystemDirectoryHandle>;
  locks: LockPort;
  sessionId: string;
  estimate: () => Promise<StorageEstimateLike>;
}

export interface OutputStore {
  /** A path relative to the storage root, e.g. `video-work/<session>/<id>/video.mp4`. */
  pathOf(id: string, fileName: string): string;
  openWriter(path: string): Promise<OutputWriter>;
  writeBlob(path: string, blob: Blob): Promise<void>;
  readFile(path: string): Promise<File>;
  /** Removes every file of one id. Safe to call when nothing is there. */
  remove(id: string): Promise<void>;
  /** Undefined when the browser does not say. */
  freeBytes(): Promise<number | undefined>;
}

export function sessionLockName(sessionId: string): string {
  return `${ROOT_FOLDER}-${sessionId}`;
}

export function rootFolderName(): string {
  return ROOT_FOLDER;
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
    close() {
      if (closed) return;
      closed = true;
      access.flush();
      access.close();
    },
  };
}

/** A sync write may store fewer bytes than asked, so keep going until all are stored. */
function writeAll(access: FileSystemSyncAccessHandle, data: Uint8Array, position: number): void {
  let written = 0;
  while (written < data.byteLength) {
    const count = access.write(data.subarray(written), { at: position + written });
    if (count <= 0) throw new Error("storage stored no bytes");
    written += count;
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
  try {
    const parent = await directoryAt(getRoot, parentSegments, { create: false });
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
