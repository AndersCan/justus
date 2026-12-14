import {
  type Catalogue,
  EDITS_VERSION,
  type EditsFile,
  isCatalogue,
  isEditRequest,
  isEditsFile,
  isRecord,
} from "./is-copy-edits.ts";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Plugin } from "vite";
import { resolve } from "node:path";

/**
 * Dev-only: saved copy edits (`.copy-edits.json` at the repo root) are written
 * by Alt+E edit mode and shown on the next load. Added to the dev server only
 * when `pnpm dev:copy` sets `VITE_COPY_EDIT=1`, never in a build.
 */
export { EDITS_VERSION };
export type { Catalogue, EditsFile };

export type Either<Failure, Success> = { left: Failure } | { right: Success };

export function left<Failure>(failure: Failure): { left: Failure } {
  return { left: failure };
}

export function right<Success>(success: Success): { right: Success } {
  return { right: success };
}

const MAX_LENGTH = 500;
const DEFAULT_EDITS_FILE = ".copy-edits.json";
const EN_PATH_SUFFIX = "/src/copy/en.json";

export interface RecordEditOptions {
  ids: string[];
  text: string;
  catalogue: Catalogue;
}

/** The file calls the plugin makes. Tests pass an in-memory fake; production uses `unsafeEditsFiles`. */
export interface EditsFiles {
  exists: (path: string) => boolean;
  readFile: (path: string) => string;
  writeFile: (file: { path: string; text: string }) => void;
  rename: (move: { source: string; target: string }) => void;
}

export const unsafeEditsFiles: EditsFiles = {
  exists: (path) => existsSync(path),
  readFile: (path) => readFileSync(path, "utf8"),
  writeFile: (file) => {
    writeFileSync(file.path, file.text);
  },
  rename: (move) => {
    renameSync(move.source, move.target);
  },
};

export interface CopyEditsOptions {
  /** Repo-relative (or absolute) path of the saved-edits file. Undefined means the default. */
  editsFile: string | undefined;
  files?: EditsFiles;
}

export interface EditsRequest {
  method: string | undefined;
  body: string;
  editsPath: string;
  enPath: string;
}

export interface EditsAnswer {
  status: number;
  body: string;
}

function parseJson(raw: string): Either<string, unknown> {
  try {
    return right(JSON.parse(raw));
  } catch {
    return left("The file is not valid JSON");
  }
}

function emptyEdits(): EditsFile {
  return { version: EDITS_VERSION, edits: {} };
}

/** An empty file when `raw` is undefined; refuses a file written by another version. */
export function readEdits(raw: string | undefined): Either<string, EditsFile> {
  if (raw === undefined) return right(emptyEdits());
  const parsed = parseJson(raw);
  if ("left" in parsed) return parsed;
  const parsedJson = parsed.right;
  if (isEditsFile(parsedJson)) return right(parsedJson);
  const version = isRecord(parsedJson) ? parsedJson.version : undefined;
  if (isRecord(parsedJson) && version !== EDITS_VERSION) {
    return left(`Unknown .copy-edits.json version ${String(version)}: update justus`);
  }
  return left(".copy-edits.json is not a copy-edits file");
}

/** Reads the saved-edits file at `path`; a missing file is an empty one. */
export function readEditsFile(
  path: string,
  files: EditsFiles = unsafeEditsFiles,
): Either<string, EditsFile> {
  try {
    return readEdits(files.exists(path) ? files.readFile(path) : undefined);
  } catch (error: unknown) {
    return left(`Could not read ${path}: ${String(error)}`);
  }
}

function textProblem(text: string): string | undefined {
  if (text === "") return "Text is empty";
  // Spread counts code points, so an emoji is one character, not two UTF-16 units.
  if (Array.from(text).length > MAX_LENGTH) return `Text is longer than ${MAX_LENGTH} characters`;
  if (/[{}]/.test(text)) return "Text has a brace; placeholders cannot be edited";
  return undefined;
}

/** Returns the file with `text` saved under each id. Reverting to the original text removes the id. */
export function recordEdit(file: EditsFile, options: RecordEditOptions): Either<string, EditsFile> {
  const { ids, catalogue } = options;
  const text = options.text.trim();
  const problem = textProblem(text);
  if (problem !== undefined) return left(problem);
  const edits = { ...file.edits };
  for (const id of ids) {
    const entry = Object.hasOwn(catalogue, id) ? catalogue[id] : undefined;
    if (entry === undefined) return left(`Unknown copy id: ${id}`);
    // `old` tracks en.json now, so a saved edit made before an en.json change cannot mask it.
    const old = entry.text;
    if (text === old) delete edits[id];
    else edits[id] = { old, new: text };
  }
  return right({ version: EDITS_VERSION, edits });
}

/**
 * The catalogue with each saved text put in place of the one in en.json. An edit whose `old`
 * no longer equals en.json was made before en.json changed, so en.json's text wins.
 */
export function applyEdits(catalogue: Catalogue, file: EditsFile): Catalogue {
  const next: Catalogue = { ...catalogue };
  for (const [id, edit] of Object.entries(file.edits)) {
    const entry = Object.hasOwn(next, id) ? next[id] : undefined;
    if (entry !== undefined && entry.text === edit.old) next[id] = { ...entry, text: edit.new };
  }
  return next;
}

function readCatalogue(
  enPath: string,
  files: EditsFiles = unsafeEditsFiles,
): Either<string, Catalogue> {
  let raw: string;
  try {
    raw = files.readFile(enPath);
  } catch (error: unknown) {
    return left(`Could not read ${enPath}: ${String(error)}`);
  }
  const parsed = parseJson(raw);
  if ("left" in parsed) return parsed;
  if (isCatalogue(parsed.right)) return right(parsed.right);
  return left("en.json is not a copy catalogue");
}

interface JsonOptions {
  status: number;
  value: unknown;
}

function json(options: JsonOptions): EditsAnswer {
  return { status: options.status, body: JSON.stringify(options.value) };
}

function saveEdit(request: EditsRequest, files: EditsFiles): EditsAnswer {
  const parsed = parseJson(request.body);
  if ("left" in parsed) return json({ status: 400, value: { error: parsed.left } });
  const editRequestJson = parsed.right;
  if (!isEditRequest(editRequestJson)) {
    return json({ status: 400, value: { error: "Bad request: expected { ids, text }" } });
  }
  const loaded = readEditsFile(request.editsPath, files);
  if ("left" in loaded) return json({ status: 400, value: { error: loaded.left } });
  const catalogue = readCatalogue(request.enPath, files);
  if ("left" in catalogue) return json({ status: 400, value: { error: catalogue.left } });
  const next = recordEdit(loaded.right, {
    ids: editRequestJson.ids,
    text: editRequestJson.text,
    catalogue: catalogue.right,
  });
  if ("left" in next) return json({ status: 400, value: { error: next.left } });
  try {
    const temporaryPath = `${request.editsPath}.tmp`;
    files.writeFile({ path: temporaryPath, text: `${JSON.stringify(next.right, undefined, 2)}\n` });
    files.rename({ source: temporaryPath, target: request.editsPath });
  } catch (error: unknown) {
    return json({ status: 500, value: { error: String(error) } });
  }
  return json({ status: 200, value: {} });
}

/** Answers one request to `/__copy-edits`: GET reads the saved edits, POST saves one edit. */
export function answerEditsRequest(
  request: EditsRequest,
  files: EditsFiles = unsafeEditsFiles,
): EditsAnswer {
  if (request.method === "GET") {
    const loaded = readEditsFile(request.editsPath, files);
    return "left" in loaded
      ? json({ status: 500, value: { error: loaded.left } })
      : json({ status: 200, value: loaded.right });
  }
  if (request.method !== "POST") return { status: 405, body: "" };
  return saveEdit(request, files);
}

/** The two calls of Vite's module graph that drop the catalogue module. */
export interface CatalogueGraph<Module> {
  getModulesByFile: (file: string) => Set<Module> | undefined;
  invalidateModule: (module: Module) => void;
}

export interface AnsweredRequest {
  method: string | undefined;
  status: number;
  enPath: string;
}

/** After a saved edit, drops the catalogue module so a reload reads the new words. */
export function dropCatalogue<Module>(
  graph: CatalogueGraph<Module>,
  request: AnsweredRequest,
): void {
  if (request.method !== "POST" || request.status !== 200) return;
  for (const module of graph.getModulesByFile(request.enPath) ?? []) graph.invalidateModule(module);
}

/** The plugin with the two hooks the tests call, typed as they are used. */
export interface EditsPlugin extends Plugin {
  configResolved: (config: { root: string }) => void;
  load: (id: string) => { code: string } | undefined;
}

export function copyEditsPlugin(options: CopyEditsOptions): EditsPlugin {
  const files = options.files ?? unsafeEditsFiles;
  let editsPath = "";
  let enPath = "";
  return {
    name: "justus-copy-edits",
    enforce: "pre",
    apply: "serve",
    configResolved(config) {
      // The repo root is two levels up from apps/web.
      const repoRoot = resolve(config.root, "../..");
      editsPath = resolve(repoRoot, options.editsFile ?? DEFAULT_EDITS_FILE);
      enPath = resolve(config.root, "src/copy/en.json");
    },
    configureServer(server) {
      server.middlewares.use("/__copy-edits", (request, response) => {
        // Chunks are joined before decoding: a character split across chunks would become U+FFFD.
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        request.on("end", () => {
          const joined = Buffer.concat(chunks);
          const body = joined.toString("utf8");
          const answer = answerEditsRequest(
            { method: request.method, body, editsPath, enPath },
            files,
          );
          dropCatalogue(server.moduleGraph, {
            method: request.method,
            status: answer.status,
            enPath,
          });
          response.statusCode = answer.status;
          response.setHeader("content-type", "application/json");
          response.end(answer.body);
        });
      });
    },
    /**
     * A load hook, not transform: it takes one argument, and no file watch is added,
     * so the page does not reload on save.
     */
    load(id: string) {
      if (!id.endsWith(EN_PATH_SUFFIX)) return undefined;
      const catalogue = readCatalogue(enPath, files);
      const edits = readEditsFile(editsPath, files);
      if ("left" in catalogue || "left" in edits) return undefined;
      return { code: JSON.stringify(applyEdits(catalogue.right, edits.right)) };
    },
  };
}
