import { type CoreError, type Either, err, ok } from "@ekrooh/bare/core";
import type { Files, Paths } from "../ports/files";

type PictureStoreOptions = { dir: string; files: Files; paths: Paths };

/** Each file in `dir` is one picture: `own.jpg`, or `<identity>.jpg` for another person. */
const OWN_NAME = "own.jpg";
const PICTURE_NAME = /^[0-9a-f]{64}\.jpg$/;
const IDENTITY = /^[0-9a-f]{64}$/;

export const PICTURE_BAD_IDENTITY = "justus.pictures/bad-identity";

export type PictureChange = { identity: string; bytes: Uint8Array | undefined };

export type PictureStore = {
  /** This person's own picture, or undefined when there is none. */
  own(): Uint8Array | undefined;
  /** Sets or deletes the own picture. Same bytes or no picture to delete tells `false`. */
  setOwn(bytes: Uint8Array | undefined): Either<CoreError, boolean>;
  /** The latest picture of `identity`; undefined when there is none or the identity is malformed. */
  of(identity: string): Uint8Array | undefined;
  /** Sets, or with undefined bytes deletes, the picture of `identity`. Tells whether anything changed. */
  set(change: PictureChange): Either<CoreError, boolean>;
  /** Deletes every other person's picture; the own picture is always kept. Tells whether anything changed. */
  keepOnly(identities: readonly string[]): Either<CoreError, boolean>;
  /** The people with a stored picture, never the own one. Empty when the folder is missing or unreadable. */
  identities(): readonly string[];
};

/** True for a public key written as 64 lowercase hex characters: the only names that reach a file. */
export function isPictureIdentity(identity: unknown): identity is string {
  return typeof identity === "string" && IDENTITY.test(identity);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The pictures in `dir`, one file each. A missing or unreadable file reads as no picture. Files are
 * replaced atomically, so a crash keeps the old picture. Bytes and identities are never logged. */
export function createPictureStore(options: PictureStoreOptions): PictureStore {
  const { dir, files, paths } = options;

  function fileOf(name: string): string {
    return paths.join(dir, name);
  }

  function readBytes(file: string): Uint8Array | undefined {
    try {
      if (!files.existsSync(file)) return undefined;
      return new Uint8Array(files.readFileSync(file) as Uint8Array);
    } catch {
      console.error("[justus] a profile picture is unreadable");
      return undefined;
    }
  }

  /** Writes `bytes` to a temp file and renames it over `file`. Throws on failure. */
  function writeBytes(file: string, bytes: Uint8Array): void {
    const tmp = `${file}.tmp`;
    files.mkdirSync(dir, { recursive: true });
    files.writeFileSync(tmp, bytes);
    files.renameSync(tmp, file);
  }

  /** Writes or deletes one picture file. Zero bytes count as no picture. */
  function change(name: string, bytes: Uint8Array | undefined): boolean {
    const file = fileOf(name);
    const current = readBytes(file);
    if (bytes === undefined || bytes.length === 0) {
      if (current === undefined) return false;
      files.unlinkSync(file);
      return true;
    }
    if (current !== undefined && sameBytes(current, bytes)) return false;
    writeBytes(file, bytes);
    return true;
  }

  return {
    own() {
      return readBytes(fileOf(OWN_NAME));
    },
    setOwn(bytes) {
      return ok(change(OWN_NAME, bytes));
    },
    of(identity) {
      if (!isPictureIdentity(identity)) return undefined;
      return readBytes(fileOf(`${identity}.jpg`));
    },
    set({ identity, bytes }) {
      if (!isPictureIdentity(identity)) {
        return err(PICTURE_BAD_IDENTITY, "identity is not 64 lowercase hex characters");
      }
      return ok(change(`${identity}.jpg`, bytes));
    },
    keepOnly(identities) {
      if (!files.existsSync(dir)) return ok(false);
      const keep = new Set<string>();
      for (const identity of identities) {
        if (isPictureIdentity(identity)) keep.add(`${identity}.jpg`);
      }
      let changed = false;
      for (const name of files.readdirSync(dir) as string[]) {
        if (!PICTURE_NAME.test(name) || keep.has(name)) continue;
        files.unlinkSync(fileOf(name));
        changed = true;
      }
      return ok(changed);
    },
    identities() {
      try {
        if (!files.existsSync(dir)) return [];
        const found: string[] = [];
        for (const name of files.readdirSync(dir)) {
          if (typeof name === "string" && PICTURE_NAME.test(name))
            found.push(name.slice(0, -".jpg".length));
        }
        return found;
      } catch {
        return [];
      }
    },
  };
}
