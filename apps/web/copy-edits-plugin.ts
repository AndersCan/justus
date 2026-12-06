import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

/**
 * Dev-only: saved copy edits (`.copy-edits.json` at the repo root) are written
 * by Alt+E edit mode and shown on the next load. Active only on `pnpm dev:copy`
 * (`VITE_COPY_EDIT=1`), never in a build.
 */
export const EDITS_VERSION = 1;

export type EditsFile = { version: 1; edits: Record<string, { old: string; new: string }> };

type Catalogue = Record<string, { text: string }>;

export interface RecordEditOptions {
  ids: string[];
  text: string;
  catalogue: Catalogue;
}

const MAX_LENGTH = 500;

/** An empty file when `raw` is undefined; refuses a file written by another version. */
export function readEdits(raw: string | undefined): EditsFile {
  if (raw === undefined) return { version: EDITS_VERSION, edits: {} };
  const parsed = JSON.parse(raw) as { version?: unknown; edits?: EditsFile["edits"] };
  if (parsed.version !== EDITS_VERSION) {
    throw new Error(`Unknown .copy-edits.json version ${String(parsed.version)}: update justus`);
  }
  return { version: EDITS_VERSION, edits: parsed.edits ?? {} };
}

/** Returns the file with `text` saved under each id. Reverting to the original text removes the id. */
export function recordEdit(file: EditsFile, options: RecordEditOptions): EditsFile {
  const { ids, text, catalogue } = options;
  const trimmed = text.trim();
  if (trimmed === "") throw new Error("Text is empty");
  if (trimmed.length > MAX_LENGTH) throw new Error(`Text is longer than ${MAX_LENGTH} characters`);
  if (/[{}]/.test(trimmed)) throw new Error("Text has a brace; placeholders cannot be edited");
  const edits = { ...file.edits };
  for (const id of ids) {
    const entry = catalogue[id];
    if (!entry) throw new Error(`Unknown copy id: ${id}`);
    const old = edits[id]?.old ?? entry.text;
    if (trimmed === old) delete edits[id];
    else edits[id] = { old, new: trimmed };
  }
  return { version: EDITS_VERSION, edits };
}

/** The catalogue with each saved text put in place of the one in en.json. */
export function applyEdits(catalogue: Catalogue, file: EditsFile): Catalogue {
  const next: Catalogue = { ...catalogue };
  for (const [id, edit] of Object.entries(file.edits)) {
    if (next[id]) next[id] = { ...next[id], text: edit.new };
  }
  return next;
}

export function copyEditsPlugin(): Plugin {
  let root = "";
  let editsPath = "";
  const enPath = () => resolve(root, "src/copy/en.json");
  const loadEdits = (): EditsFile =>
    readEdits(existsSync(editsPath) ? readFileSync(editsPath, "utf8") : undefined);
  const loadCatalogue = (): Catalogue => JSON.parse(readFileSync(enPath(), "utf8")) as Catalogue;

  return {
    name: "justus-copy-edits",
    enforce: "pre",
    apply: (_config, env) => env.command === "serve" && process.env.VITE_COPY_EDIT === "1",
    configResolved(config) {
      root = config.root;
      // The repo root is two levels up from apps/web; a relative override is taken from there too.
      const override = process.env.JUSTUS_COPY_EDITS_FILE;
      editsPath = resolve(root, "../..", override ?? ".copy-edits.json");
    },
    configureServer(server) {
      server.middlewares.use("/__copy-edits", (req, res) => {
        if (req.method === "GET") {
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(loadEdits()));
          return;
        }
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end();
          return;
        }
        let body = "";
        req.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        req.on("end", () => {
          res.setHeader("content-type", "application/json");
          try {
            const { ids, text } = JSON.parse(body) as { ids: string[]; text: string };
            if (!Array.isArray(ids) || typeof text !== "string") throw new Error("Bad request");
            const next = recordEdit(loadEdits(), { ids, text, catalogue: loadCatalogue() });
            const tmp = `${editsPath}.tmp`;
            writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
            renameSync(tmp, editsPath);
            res.end("{}");
          } catch (error) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }));
          }
        });
      });
    },
    transform(code, id) {
      if (!id.endsWith("/src/copy/en.json")) return null;
      const edited = applyEdits(JSON.parse(code) as Catalogue, loadEdits());
      // No addWatchFile: the page must not reload on save.
      return { code: JSON.stringify(edited), map: null };
    },
  };
}
