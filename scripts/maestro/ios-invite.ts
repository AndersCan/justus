/**
 * Helpers for scripts/maestro-ios.mjs: which Maestro flow to run, and the reply for the page server
 * that serves docs/site/public under /justus/ the way GitHub Pages does.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript" };

export interface FlowOptions {
  ipad: boolean;
  invite: boolean;
}

export function flowFor(options: FlowOptions): string {
  if (options.ipad) return ".maestro/ios/ipad-share.yaml";
  if (options.invite) return ".maestro/ios/invite-page.yaml";
  return ".maestro/flows/first-run.yaml";
}

function unsafeIsFile(file: string): boolean {
  return existsSync(file) && statSync(file).isFile();
}

function unsafeRead(file: string): Buffer {
  return readFileSync(file);
}

export interface PageRequest {
  url?: string;
  publicDir: string;
  isFile?: (file: string) => boolean;
  read?: (file: string) => Buffer;
}

export interface PageReply {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string;
}

export function pageReply(options: PageRequest): PageReply {
  const { publicDir } = options;
  const isFile = options.isFile ?? unsafeIsFile;
  const read = options.read ?? unsafeRead;
  const pathname = new URL(options.url ?? "/", "http://127.0.0.1").pathname;
  const relative = pathname.startsWith("/justus/") ? pathname.slice("/justus/".length) : "";
  const file = path.join(publicDir, relative.endsWith("/") ? `${relative}index.html` : relative);
  const inside = relative !== "" && file.startsWith(`${publicDir}${path.sep}`);
  if (!inside || !isFile(file)) return { status: 404, headers: {}, body: "not found" };
  return {
    status: 200,
    headers: { "content-type": types[path.extname(file)] ?? "text/plain" },
    body: read(file),
  };
}
