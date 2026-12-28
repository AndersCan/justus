/**
 * In-memory stand-in for the Files port: a tree of directories, files and
 * symlinks keyed by absolute POSIX path. Nothing touches the disk. Errors carry
 * Node-style codes so callers that branch on ENOENT and friends behave the same.
 */
import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import { Readable, Writable } from "node:stream";
import type { Files } from "../../src/ports/files.ts";

export type FakeFiles = Files & {
  createWriteStream(
    filePath: string,
    options: WriteStreamOptions,
  ): ReturnType<Files["createWriteStream"]>;
  symlinkSync(target: string, link: string): void;
  mkdtempSync(prefix: string): string;
};

interface FailureSite {
  syscall: string;
  path: string;
}

interface FsFailure extends FailureSite {
  code: string;
}

interface SyscallOptions {
  syscall: string;
}

interface ResolveOptions extends SyscallOptions {
  followLast: boolean;
}

interface MkdirOptions {
  recursive?: boolean;
}

interface RmOptions {
  recursive?: boolean;
  force?: boolean;
}

interface ReadFileOptions {
  encoding?: string;
}

interface WriteStreamOptions {
  highWaterMark?: number;
}

interface OpenFile {
  node: Extract<Node, { kind: "file" }>;
  /** Where the next read or write without a position lands. */
  position: number;
}

interface ReadRangeOptions {
  start?: number;
  end?: number;
}

type Node =
  | { kind: "dir"; mtimeMs: number }
  | { kind: "file"; data: Buffer; mtimeMs: number }
  | { kind: "link"; target: string; mtimeMs: number };

type Resolved = { key: string } | { failure: FsFailure };

const MAX_LINKS = 40;
const SUFFIX_ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

const MESSAGES: Record<string, string> = {
  ENOENT: "no such file or directory",
  EEXIST: "file already exists",
  ENOTDIR: "not a directory",
  EISDIR: "illegal operation on a directory",
  ENOTEMPTY: "directory not empty",
  EINVAL: "invalid argument",
  ELOOP: "too many symbolic links encountered",
  EBADF: "bad file descriptor",
};

function failureError(failure: FsFailure): Error {
  const description = MESSAGES[failure.code] ?? failure.code;
  return Object.assign(
    new Error(`${failure.code}: ${description}, ${failure.syscall} '${failure.path}'`),
    failure,
  );
}

/** The fake's only throw sites: Node reports these failures by throwing, so the fake does too. */
function unsafeThrow(error: Error): never {
  throw error;
}

function unsafeFail(failure: FsFailure): never {
  throw failureError(failure);
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function errorFrom(attempt: () => void): Error | undefined {
  try {
    attempt();
    return undefined;
  } catch (error: unknown) {
    return toError(error);
  }
}

function splitPath(filePath: string): string[] {
  const names: string[] = [];
  for (const name of posix.resolve("/", filePath).split("/")) {
    if (name !== "") names.push(name);
  }
  return names;
}

function childPrefix(key: string): string {
  return key === "/" ? "/" : `${key}/`;
}

function dirNode(): Node {
  return { kind: "dir", mtimeMs: Date.now() };
}

function fileNode(data: Buffer): Node {
  return { kind: "file", data, mtimeMs: Date.now() };
}

function sizeOf(node: Node): number {
  if (node.kind === "file") return node.data.length;
  if (node.kind === "link") return Buffer.byteLength(node.target);
  return 0;
}

function statOf(node: Node) {
  return {
    size: sizeOf(node),
    mtimeMs: node.mtimeMs,
    isFile: () => node.kind === "file",
    isDirectory: () => node.kind === "dir",
    isSymbolicLink: () => node.kind === "link",
  };
}

function randomSuffix(): string {
  let suffix = "";
  for (const byte of randomBytes(6)) {
    suffix += SUFFIX_ALPHABET.charAt(byte % SUFFIX_ALPHABET.length);
  }
  return suffix;
}

/**
 * The bare-fs signatures use overloads over `Path` and option types that one
 * object literal cannot satisfy, so the fake's methods are typed by their own
 * shape and widened here, in the only cast in this file.
 */
function asFakeFiles(methods: object): FakeFiles {
  return methods as FakeFiles;
}

export function createFakeFiles(): FakeFiles {
  const entries = new Map<string, Node>([["/", dirNode()]]);

  /** Open files by handle. A handle keeps its file, also after the name is unlinked. */
  const openFiles = new Map<number, OpenFile>();
  let lastHandle = 2;

  function requireOpen(handle: number, options: SyscallOptions): OpenFile {
    const open = openFiles.get(handle);
    if (open === undefined) {
      unsafeFail({ code: "EBADF", syscall: options.syscall, path: String(handle) });
    }
    return open;
  }

  /** Resolves every symlink along `filePath`; the final component is followed only when asked. */
  function resolve(filePath: string, options: ResolveOptions): Resolved {
    function failure(code: string): Resolved {
      return { failure: { code, syscall: options.syscall, path: filePath } };
    }

    let pending = splitPath(filePath);
    let current = "/";
    let hops = 0;
    while (pending.length > 0) {
      const [name = "", ...rest] = pending;
      pending = rest;
      const isLast = rest.length === 0;
      const next = posix.join(current, name);
      const node = entries.get(next);
      const followable = !isLast || options.followLast;
      if (node?.kind === "link" && followable) {
        hops += 1;
        if (hops > MAX_LINKS) return failure("ELOOP");
        pending = [...splitPath(posix.resolve(current, node.target)), ...pending];
        current = "/";
        continue;
      }
      const intermediate = !isLast;
      if (intermediate && node === undefined) return failure("ENOENT");
      if (intermediate && node?.kind !== "dir") return failure("ENOTDIR");
      current = next;
    }
    return { key: current };
  }

  function keyOf(filePath: string, options: ResolveOptions): string {
    const outcome = resolve(filePath, options);
    return "key" in outcome ? outcome.key : unsafeFail({ ...outcome.failure });
  }

  /** Key of the entry `filePath` names itself: its parent must exist; a final symlink is not followed. */
  function entryKeyOf(filePath: string, options: SyscallOptions): string {
    const absolute = posix.resolve("/", filePath);
    const parentKey = keyOf(posix.dirname(absolute), {
      syscall: options.syscall,
      followLast: true,
    });
    const parent = entries.get(parentKey);
    if (parent === undefined) {
      unsafeFail({ code: "ENOENT", syscall: options.syscall, path: filePath });
    }
    if (parent.kind !== "dir") {
      unsafeFail({ code: "ENOTDIR", syscall: options.syscall, path: filePath });
    }
    return posix.join(parentKey, posix.basename(absolute));
  }

  function requireNode(key: string, site: FailureSite): Node {
    const node = entries.get(key);
    if (node === undefined) {
      unsafeFail({ ...site, code: "ENOENT" });
    }
    return node;
  }

  function childNames(key: string): string[] {
    const prefix = childPrefix(key);
    const names: string[] = [];
    for (const entryKey of entries.keys()) {
      if (entryKey === key || !entryKey.startsWith(prefix)) continue;
      const name = entryKey.slice(prefix.length);
      if (!name.includes("/")) names.push(name);
    }
    return names.sort();
  }

  function readRange(filePath: string, options: ReadRangeOptions): Buffer {
    const site = { syscall: "open", path: filePath };
    const node = requireNode(keyOf(filePath, { syscall: "open", followLast: true }), site);
    if (node.kind !== "file") {
      unsafeFail({ code: "EISDIR", syscall: "read", path: filePath });
    }
    const start = options.start ?? 0;
    const end = options.end ?? node.data.length - 1;
    return Buffer.from(node.data.subarray(start, end + 1));
  }

  function createEmptyFile(filePath: string): Node {
    const key = keyOf(filePath, { syscall: "open", followLast: true });
    if (entries.get(key)?.kind === "dir") {
      unsafeFail({ code: "EISDIR", syscall: "open", path: filePath });
    }
    const file = fileNode(Buffer.alloc(0));
    entries.set(key, file);
    return file;
  }

  function makeTempDir(prefix: string): string {
    for (;;) {
      const name = prefix + randomSuffix();
      const key = entryKeyOf(name, { syscall: "mkdtemp" });
      if (!entries.has(key)) {
        entries.set(key, dirNode());
        return name;
      }
    }
  }

  const fakeFiles = {
    /** A roomy disk; a test that wants a full one replaces this. */
    statfsSync(_filePath: string) {
      return {
        type: 0,
        bsize: 4096,
        blocks: 2 ** 28,
        bfree: 2 ** 27,
        bavail: 2 ** 27,
        files: 0,
        ffree: 0,
        frsize: 4096,
      };
    },

    statSync(filePath: string) {
      const site = { syscall: "stat", path: filePath };
      return statOf(requireNode(keyOf(filePath, { syscall: "stat", followLast: true }), site));
    },

    lstatSync(filePath: string) {
      const site = { syscall: "lstat", path: filePath };
      return statOf(requireNode(entryKeyOf(filePath, { syscall: "lstat" }), site));
    },

    existsSync(filePath: string) {
      const outcome = resolve(filePath, { syscall: "stat", followLast: true });
      return "key" in outcome && entries.has(outcome.key);
    },

    readFileSync(filePath: string, options?: string | ReadFileOptions) {
      const node = requireNode(keyOf(filePath, { syscall: "open", followLast: true }), {
        syscall: "open",
        path: filePath,
      });
      if (node.kind !== "file") {
        unsafeFail({ code: "EISDIR", syscall: "read", path: filePath });
      }
      const bytes = Buffer.from(node.data);
      const encoding = typeof options === "string" ? options : options?.encoding;
      return encoding !== undefined && Buffer.isEncoding(encoding)
        ? bytes.toString(encoding)
        : bytes;
    },

    writeFileSync(filePath: string, data: string | Uint8Array) {
      const key = keyOf(filePath, { syscall: "open", followLast: true });
      if (entries.get(key)?.kind === "dir") {
        unsafeFail({ code: "EISDIR", syscall: "open", path: filePath });
      }
      const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
      entries.set(key, fileNode(bytes));
    },

    /** The modes the backend uses: "r" for a file that exists, "w" for a new or emptied one. */
    openSync(filePath: string, mode: "r" | "w" = "r") {
      const key = keyOf(filePath, { syscall: "open", followLast: true });
      const node =
        mode === "w"
          ? createEmptyFile(filePath)
          : requireNode(key, { syscall: "open", path: filePath });
      if (node.kind !== "file") {
        unsafeFail({ code: "EISDIR", syscall: "open", path: filePath });
      }
      lastHandle += 1;
      openFiles.set(lastHandle, { node, position: 0 });
      return lastHandle;
    },

    /** Nothing to do: there is no disk that could be behind. */
    fsyncSync(handle: number) {
      requireOpen(handle, { syscall: "fsync" });
    },

    closeSync(handle: number) {
      requireOpen(handle, { syscall: "close" });
      openFiles.delete(handle);
    },

    readSync(handle: number, target: Uint8Array, ...range: Array<number | undefined>) {
      const open = requireOpen(handle, { syscall: "read" });
      const [offset = 0, length = target.byteLength - offset, position = -1] = range;
      const start = position < 0 ? open.position : position;
      const piece = open.node.data.subarray(start, start + length);
      target.set(piece, offset);
      if (position < 0) {
        open.position += piece.byteLength;
      }
      return piece.byteLength;
    },

    writeSync(handle: number, source: Uint8Array, ...range: Array<number | undefined>) {
      const open = requireOpen(handle, { syscall: "write" });
      const [offset = 0, length = source.byteLength - offset, position = -1] = range;
      const start = position < 0 ? open.position : position;
      const { data } = open.node;
      const grown = Buffer.alloc(Math.max(data.byteLength, start + length));
      grown.set(data);
      grown.set(source.subarray(offset, offset + length), start);
      open.node.data = grown;
      if (position < 0) {
        open.position += length;
      }
      return length;
    },

    mkdirSync(filePath: string, options: MkdirOptions = {}) {
      if (!options.recursive) {
        const key = entryKeyOf(filePath, { syscall: "mkdir" });
        if (entries.has(key)) {
          unsafeFail({ code: "EEXIST", syscall: "mkdir", path: filePath });
        }
        entries.set(key, dirNode());
        return;
      }
      const names = splitPath(filePath);
      let current = "/";
      for (const [index, name] of names.entries()) {
        const childPath = posix.join(current, name);
        const isLastName = index === names.length - 1;
        if (isLastName && entries.get(childPath)?.kind === "link") {
          const outcome = resolve(childPath, { syscall: "mkdir", followLast: true });
          if ("key" in outcome && entries.get(outcome.key)?.kind === "dir") return;
          unsafeFail({ code: "EEXIST", syscall: "mkdir", path: filePath });
        }
        current = keyOf(childPath, { syscall: "mkdir", followLast: true });
        const node = entries.get(current);
        if (node === undefined) {
          entries.set(current, dirNode());
        } else if (node.kind !== "dir") {
          unsafeFail({ code: isLastName ? "EEXIST" : "ENOTDIR", syscall: "mkdir", path: filePath });
        }
      }
    },

    readdirSync(filePath: string) {
      const key = keyOf(filePath, { syscall: "scandir", followLast: true });
      if (requireNode(key, { syscall: "scandir", path: filePath }).kind !== "dir") {
        unsafeFail({ code: "ENOTDIR", syscall: "scandir", path: filePath });
      }
      return childNames(key);
    },

    renameSync(sourcePath: string, targetPath: string) {
      const sourceKey = entryKeyOf(sourcePath, { syscall: "rename" });
      const node = requireNode(sourceKey, { syscall: "rename", path: sourcePath });
      const targetKey = entryKeyOf(targetPath, { syscall: "rename" });
      if (sourceKey === targetKey) return;
      const sourcePrefix = childPrefix(sourceKey);
      const targetInsideSource = node.kind === "dir" && targetKey.startsWith(sourcePrefix);
      if (targetInsideSource) {
        unsafeFail({ code: "EINVAL", syscall: "rename", path: targetPath });
      }
      const existing = entries.get(targetKey);
      const targetIsDir = existing?.kind === "dir";
      const sourceIsDir = node.kind === "dir";
      if (targetIsDir && !sourceIsDir) {
        unsafeFail({ code: "EISDIR", syscall: "rename", path: targetPath });
      }
      if (targetIsDir && childNames(targetKey).length > 0) {
        unsafeFail({ code: "ENOTEMPTY", syscall: "rename", path: targetPath });
      }
      const targetIsFile = existing !== undefined && !targetIsDir;
      if (targetIsFile && sourceIsDir) {
        unsafeFail({ code: "ENOTDIR", syscall: "rename", path: targetPath });
      }
      const moved = [...entries].filter(
        ([key]) => key === sourceKey || key.startsWith(sourcePrefix),
      );
      for (const [key] of moved) entries.delete(key);
      entries.delete(targetKey);
      for (const [key, movedNode] of moved) {
        entries.set(targetKey + key.slice(sourceKey.length), movedNode);
      }
    },

    unlinkSync(filePath: string) {
      const key = entryKeyOf(filePath, { syscall: "unlink" });
      if (requireNode(key, { syscall: "unlink", path: filePath }).kind === "dir") {
        unsafeFail({ code: "EISDIR", syscall: "unlink", path: filePath });
      }
      entries.delete(key);
    },

    readlinkSync(filePath: string) {
      const node = requireNode(entryKeyOf(filePath, { syscall: "readlink" }), {
        syscall: "readlink",
        path: filePath,
      });
      if (node.kind !== "link") {
        unsafeFail({ code: "EINVAL", syscall: "readlink", path: filePath });
      }
      return node.target;
    },

    rmSync(filePath: string, options: RmOptions = {}) {
      const error = errorFrom(() => removeEntry(filePath, options));
      const ignorable =
        options.force === true && error !== undefined && "code" in error && error.code === "ENOENT";
      if (error !== undefined && !ignorable) {
        unsafeThrow(error);
      }
    },

    createReadStream(filePath: string, options: ReadRangeOptions = {}) {
      const chunks: Buffer[] = [];
      const error = errorFrom(() => {
        chunks.push(readRange(filePath, options));
      });
      const stream = Readable.from(chunks, { objectMode: false });
      if (error !== undefined) {
        stream.destroy(error);
      }
      return stream;
    },

    createWriteStream(filePath: string, options: WriteStreamOptions = {}) {
      let file: Node | undefined;
      let closed = false;
      const openError = errorFrom(() => {
        file = createEmptyFile(filePath);
      });
      const stream = new Writable({
        highWaterMark: options.highWaterMark,
        write(chunk: Buffer, _encoding, done) {
          setImmediate(() => {
            if (file?.kind === "file" && !closed) {
              file.data = Buffer.concat([file.data, chunk]);
            }
            done();
          });
        },
        destroy(error, callback) {
          closed = true;
          callback(error);
        },
      });
      if (openError !== undefined) {
        stream.destroy(openError);
      }
      return stream;
    },

    symlinkSync(target: string, link: string) {
      const key = entryKeyOf(link, { syscall: "symlink" });
      if (entries.has(key)) {
        unsafeFail({ code: "EEXIST", syscall: "symlink", path: link });
      }
      entries.set(key, { kind: "link", target, mtimeMs: Date.now() });
    },

    mkdtempSync(prefix: string) {
      return makeTempDir(prefix);
    },
  };

  function removeEntry(filePath: string, options: RmOptions): void {
    const key = entryKeyOf(filePath, { syscall: "rm" });
    const node = entries.get(key);
    if (node === undefined) {
      unsafeFail({ code: "ENOENT", syscall: "rm", path: filePath });
    }
    if (node.kind === "dir" && !options.recursive) {
      unsafeFail({ code: "ERR_FS_EISDIR", syscall: "rm", path: filePath });
    }
    const prefix = childPrefix(key);
    for (const entryKey of entries.keys()) {
      const isSelf = entryKey === key;
      const isInside = node.kind === "dir" && entryKey.startsWith(prefix);
      if (isSelf || isInside) {
        entries.delete(entryKey);
      }
    }
  }

  return asFakeFiles(fakeFiles);
}
