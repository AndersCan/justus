import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/** Reads the entries of a directory. */
function unsafeListDir(dir: string): Dirent[] {
  return readdirSync(dir, { withFileTypes: true });
}

/** Reads a file as UTF-8 text. */
function unsafeReadText(file: string): string {
  return readFileSync(file, "utf8");
}

/** The part of a directory entry the page scan reads. */
export interface DirEntry {
  name: string;
  isDirectory: () => boolean;
}

export interface PageIo {
  listDir?: (dir: string) => DirEntry[];
  readText?: (file: string) => string;
}

interface PageFilesOptions {
  listDir: (dir: string) => DirEntry[];
}

/** Lists every .mdx page under dir, nested folders included. */
function pageFiles(dir: string, options: PageFilesOptions): string[] {
  const files: string[] = [];
  for (const entry of options.listDir(dir)) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...pageFiles(path, options));
    else if (entry.name.endsWith(".mdx")) files.push(path);
  }
  return files;
}

/**
 * Lists each machine src that a docs page shows more than once, across every
 * page under dir. A Machine tag may span several lines.
 */
export function machinesShownTwice(dir: string, io: PageIo = {}): string[] {
  const listDir = io.listDir ?? unsafeListDir;
  const readText = io.readText ?? unsafeReadText;
  const problems: string[] = [];
  for (const file of pageFiles(dir, { listDir })) {
    const shown: string[] = [];
    for (const match of readText(file).matchAll(/<Machine\b[^>]*?\ssrc="([^"]+)"/g)) {
      shown.push(match[1]);
    }
    for (let i = 0; i < shown.length; i++) {
      if (shown.indexOf(shown[i]) !== i) problems.push(`${relative(dir, file)}: ${shown[i]}`);
    }
  }
  return problems;
}
