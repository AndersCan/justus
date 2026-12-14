import { describe, expect, it } from "vite-plus/test";
import {
  answerEditsRequest,
  applyEdits,
  copyEditsPlugin,
  dropCatalogue,
  type EditsFile,
  type EditsFiles,
  type EditsPlugin,
  readEdits,
  recordEdit,
} from "./copy-edits-plugin.ts";
import { join } from "node:path";

const catalogue = {
  a: { text: "Skip" },
  b: { text: "Hi {name}" },
};
const empty: EditsFile = { version: 1, edits: {} };

interface SaveOptions {
  ids: string[];
  text: string;
}

/** The saved file after an edit; fails the test when the edit is refused. */
function savedEdits(file: EditsFile, options: SaveOptions): EditsFile {
  const next = recordEdit(file, { ...options, catalogue });
  if (!("right" in next)) throw new Error(`refused: ${next.left}`);
  return next.right;
}

describe("readEdits", () => {
  it("is empty when there is no file", () => {
    expect(readEdits(undefined)).toEqual({ right: empty });
  });

  it("refuses an unknown version", () => {
    expect(readEdits(JSON.stringify({ version: 2, edits: {} }))).toEqual({
      left: "Unknown .copy-edits.json version 2: update justus",
    });
  });

  it("accepts text of exactly 500 characters and refuses 501", () => {
    expect(recordEdit(empty, { ids: ["a"], text: "x".repeat(500), catalogue })).toMatchObject({
      right: {},
    });
    expect(recordEdit(empty, { ids: ["a"], text: "x".repeat(501), catalogue })).toEqual({
      left: "Text is longer than 500 characters",
    });
  });

  it("refuses text that is not JSON", () => {
    expect(readEdits("{")).toEqual({ left: "The file is not valid JSON" });
  });

  it("refuses JSON that is not an edits file", () => {
    expect(readEdits(JSON.stringify({ version: 1, edits: [] }))).toEqual({
      left: ".copy-edits.json is not a copy-edits file",
    });
  });
});

describe("recordEdit", () => {
  it("saves the old and the new text", () => {
    const next = savedEdits(empty, { ids: ["a"], text: "Later" });
    expect(next.edits).toEqual({ a: { old: "Skip", new: "Later" } });
  });

  it("keeps the first old text across later edits", () => {
    const once = savedEdits(empty, { ids: ["a"], text: "Later" });
    const twice = savedEdits(once, { ids: ["a"], text: "Next" });
    expect(twice.edits.a).toEqual({ old: "Skip", new: "Next" });
  });

  it("removes the id when the text is put back to the original", () => {
    const once = savedEdits(empty, { ids: ["a"], text: "Later" });
    const back = savedEdits(once, { ids: ["a"], text: "Skip" });
    expect(back.edits).toEqual({});
  });

  it("trims the text before saving", () => {
    expect(savedEdits(empty, { ids: ["a"], text: "  Later " }).edits.a?.new).toBe("Later");
  });

  it("refuses an unknown id, empty text, long text and braces", () => {
    expect(recordEdit(empty, { ids: ["zzz"], text: "x", catalogue })).toEqual({
      left: "Unknown copy id: zzz",
    });
    expect(recordEdit(empty, { ids: ["a"], text: "  ", catalogue })).toEqual({
      left: "Text is empty",
    });
    expect(recordEdit(empty, { ids: ["a"], text: "x".repeat(501), catalogue })).toEqual({
      left: "Text is longer than 500 characters",
    });
    expect(recordEdit(empty, { ids: ["a"], text: "Hi {name}", catalogue })).toEqual({
      left: "Text has a brace; placeholders cannot be edited",
    });
  });
});

describe("applyEdits", () => {
  it("puts saved text in place of the catalogue text, and leaves the rest", () => {
    const file = savedEdits(empty, { ids: ["a"], text: "Later" });
    expect(applyEdits(catalogue, file)).toEqual({ a: { text: "Later" }, b: { text: "Hi {name}" } });
  });

  it("skips an edited id that is no longer in the catalogue", () => {
    const file: EditsFile = { version: 1, edits: { gone: { old: "Old", new: "New" } } };
    expect(applyEdits(catalogue, file)).toEqual(catalogue);
  });
});

const catalogueJson = JSON.stringify({ a: { text: "Skip" }, b: { text: "Hi {name}" } });

/**
 * An in-memory stand-in for the file calls. `texts` holds files by path; `dirs` holds
 * directories, which cannot be read or written as files.
 */
interface MemoryFiles extends EditsFiles {
  texts: Map<string, string>;
  dirs: Set<string>;
}

function notAFile(path: string): never {
  throw new Error(`not a readable file: ${path}`);
}

function memoryFiles(): MemoryFiles {
  const texts = new Map<string, string>();
  const dirs = new Set<string>();
  return {
    texts,
    dirs,
    exists: (path) => texts.has(path) || dirs.has(path),
    readFile: (path) => {
      if (dirs.has(path)) return notAFile(path);
      return texts.get(path) ?? notAFile(path);
    },
    writeFile: (file) => {
      if (dirs.has(file.path)) notAFile(file.path);
      texts.set(file.path, file.text);
    },
    rename: (move) => {
      const text = texts.get(move.source) ?? notAFile(move.source);
      texts.delete(move.source);
      texts.set(move.target, text);
    },
  };
}

/** A repo laid out like justus: `<repo>/apps/web` is the Vite root, en.json sits under src/copy. */
interface Repo {
  root: string;
  editsPath: string;
  enPath: string;
}

/** A repo and the in-memory files that stand for its disk. */
interface Fixture {
  repo: Repo;
  files: MemoryFiles;
}

function makeRepo(enJson: string = catalogueJson): Fixture {
  const files = memoryFiles();
  const root = "/repo";
  const webRoot = join(root, "apps", "web");
  const enPath = join(webRoot, "src", "copy", "en.json");
  files.texts.set(enPath, enJson);
  return {
    repo: { root: webRoot, editsPath: join(root, ".copy-edits.json"), enPath },
    files,
  };
}

/** The plugin's hooks, which Vite calls with a config object. */
interface PluginOptions {
  repo: Repo;
  files: MemoryFiles;
  editsFile?: string;
}

function pluginFor(options: PluginOptions): EditsPlugin {
  const plugin = copyEditsPlugin({ editsFile: options.editsFile, files: options.files });
  plugin.configResolved({ root: options.repo.root });
  return plugin;
}

describe("plugin metadata", () => {
  it("is named, runs before other plugins, and is serve-only", () => {
    const plugin = copyEditsPlugin({ editsFile: undefined });
    expect(plugin).toMatchObject({ name: "justus-copy-edits", enforce: "pre", apply: "serve" });
  });
});

describe("answerEditsRequest", () => {
  it("GET answers an empty file when nothing is saved", () => {
    const { repo, files } = makeRepo();
    expect(answerEditsRequest({ method: "GET", body: "", ...repo }, files)).toEqual({
      status: 200,
      body: JSON.stringify({ version: 1, edits: {} }),
    });
  });

  it("GET answers 500 with the reason when the saved file is unreadable", () => {
    const { repo, files } = makeRepo();
    files.texts.set(repo.editsPath, JSON.stringify({ version: 9, edits: {} }));
    expect(answerEditsRequest({ method: "GET", body: "", ...repo }, files)).toEqual({
      status: 500,
      body: JSON.stringify({ error: "Unknown .copy-edits.json version 9: update justus" }),
    });
  });

  it("refuses other methods with 405", () => {
    const { repo, files } = makeRepo();
    expect(answerEditsRequest({ method: "PUT", body: "", ...repo }, files)).toEqual({
      status: 405,
      body: "",
    });
  });

  it("POST refuses a body that is not JSON, or not { ids, text }", () => {
    const { repo, files } = makeRepo();
    expect(answerEditsRequest({ method: "POST", body: "{", ...repo }, files)).toEqual({
      status: 400,
      body: JSON.stringify({ error: "The file is not valid JSON" }),
    });
    expect(
      answerEditsRequest({ method: "POST", body: JSON.stringify({ ids: "a" }), ...repo }, files),
    ).toEqual({
      status: 400,
      body: JSON.stringify({ error: "Bad request: expected { ids, text }" }),
    });
  });

  it("POST refuses an unknown id and leaves no file behind", () => {
    const { repo, files } = makeRepo();
    const answer = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["zzz"], text: "Later" }),
        ...repo,
      },
      files,
    );
    expect(answer).toEqual({
      status: 400,
      body: JSON.stringify({ error: "Unknown copy id: zzz" }),
    });
    expect(files.exists(repo.editsPath)).toBe(false);
  });

  it("POST refuses when en.json is not a catalogue", () => {
    const { repo, files } = makeRepo("[1]");
    const answer = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["a"], text: "Later" }),
        ...repo,
      },
      files,
    );
    expect(answer).toEqual({
      status: 400,
      body: JSON.stringify({ error: "en.json is not a copy catalogue" }),
    });
  });

  it("POST saves the edit as 2-space JSON with a newline, and GET reads it back", () => {
    const { repo, files } = makeRepo();
    const saved = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["a"], text: "  Later " }),
        ...repo,
      },
      files,
    );
    expect(saved).toEqual({ status: 200, body: "{}" });
    const text = files.texts.get(repo.editsPath);
    expect(text).toBe(
      `${JSON.stringify({ version: 1, edits: { a: { old: "Skip", new: "Later" } } }, undefined, 2)}\n`,
    );
    expect(files.exists(`${repo.editsPath}.tmp`)).toBe(false);
    const read = answerEditsRequest({ method: "GET", body: "", ...repo }, files);
    expect(read.status).toBe(200);
    expect(readEdits(read.body)).toEqual({
      right: { version: 1, edits: { a: { old: "Skip", new: "Later" } } },
    });
  });

  it("POST refuses an en.json that is not JSON", () => {
    const { repo, files } = makeRepo("{");
    const answer = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["a"], text: "Later" }),
        ...repo,
      },
      files,
    );
    expect(answer).toEqual({
      status: 400,
      body: JSON.stringify({ error: "The file is not valid JSON" }),
    });
  });

  it("POST answers 400 when the saved file cannot be read", () => {
    const { repo, files } = makeRepo();
    files.dirs.add(repo.editsPath);
    const answer = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["a"], text: "Later" }),
        ...repo,
      },
      files,
    );
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toEqual({ error: expect.stringContaining("Could not read") });
  });

  it("POST answers 400 when en.json cannot be read", () => {
    const { repo, files } = makeRepo();
    files.texts.delete(repo.enPath);
    const answer = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["a"], text: "Later" }),
        ...repo,
      },
      files,
    );
    expect(answer.status).toBe(400);
    expect(JSON.parse(answer.body)).toEqual({ error: expect.stringContaining("Could not read") });
  });

  it("POST answers 500 when the file cannot be written", () => {
    const { repo, files } = makeRepo();
    files.dirs.add(`${repo.editsPath}.tmp`);
    const answer = answerEditsRequest(
      {
        method: "POST",
        body: JSON.stringify({ ids: ["a"], text: "Later" }),
        ...repo,
      },
      files,
    );
    expect(answer.status).toBe(500);
  });
});

describe("load hook", () => {
  it("leaves other modules alone", () => {
    const { repo, files } = makeRepo();
    expect(pluginFor({ repo, files }).load("/src/main.ts")).toBeUndefined();
  });

  it("serves en.json with saved text in place of the catalogue text", () => {
    const { repo, files } = makeRepo();
    files.texts.set(
      repo.editsPath,
      JSON.stringify({ version: 1, edits: { a: { old: "Skip", new: "Later" } } }),
    );
    const loaded = pluginFor({ repo, files }).load(repo.enPath);
    expect(JSON.parse(loaded?.code ?? "null")).toEqual({
      a: { text: "Later" },
      b: { text: "Hi {name}" },
    });
  });

  it("serves nothing when the catalogue is not JSON", () => {
    const { repo, files } = makeRepo("{");
    expect(pluginFor({ repo, files }).load(repo.enPath)).toBeUndefined();
  });

  it("serves nothing when the edits file or the catalogue is unreadable", () => {
    const bad = makeRepo();
    bad.files.texts.set(bad.repo.editsPath, "{");
    expect(pluginFor({ repo: bad.repo, files: bad.files }).load(bad.repo.enPath)).toBeUndefined();

    const badCatalogue = makeRepo("[1]");
    expect(
      pluginFor({ repo: badCatalogue.repo, files: badCatalogue.files }).load(
        badCatalogue.repo.enPath,
      ),
    ).toBeUndefined();
  });

  it("reads the edits file from the override path when one is given", () => {
    const { repo, files } = makeRepo();
    const override = join(repo.root, "override.json");
    files.texts.set(
      override,
      JSON.stringify({ version: 1, edits: { b: { old: "Hi {name}", new: "x" } } }),
    );
    const loaded = pluginFor({ repo, files, editsFile: override }).load(repo.enPath);
    expect(JSON.parse(loaded?.code ?? "null")).toEqual({
      a: { text: "Skip" },
      b: { text: "x" },
    });
  });
});

describe("dropCatalogue", () => {
  /** A module graph that records the modules it drops. */
  function graph() {
    const dropped: string[] = [];
    return {
      dropped,
      getModulesByFile: (file: string) => new Set([`${file}?import`]),
      invalidateModule: (module: string) => {
        dropped.push(module);
      },
    };
  }

  it("drops the catalogue module after a saved edit", () => {
    const modules = graph();
    dropCatalogue(modules, { method: "POST", status: 200, enPath: "/en.json" });
    expect(modules.dropped).toEqual(["/en.json?import"]);
  });

  it("keeps it after a refused save or a read", () => {
    const modules = graph();
    dropCatalogue(modules, { method: "POST", status: 400, enPath: "/en.json" });
    dropCatalogue(modules, { method: "GET", status: 200, enPath: "/en.json" });
    expect(modules.dropped).toEqual([]);
  });
});
