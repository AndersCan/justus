import {
  applyEdits,
  copyEditsPlugin,
  type EditsFile,
  type EditsFiles,
  type EditsPlugin,
  recordEdit,
} from "./copy-edits-plugin.ts";
import { describe, expect, test } from "vite-plus/test";
import { EventEmitter } from "node:events";
import { join } from "node:path";

const catalogue = { k: { text: "x" } };
const empty: EditsFile = { version: 1, edits: {} };

describe("length limit", () => {
  // #1185: the limit counts characters, not UTF-16 code units; an emoji is one character.
  test("counts an emoji as one character", () => {
    expect(recordEdit(empty, { ids: ["k"], text: "😀".repeat(300), catalogue })).toMatchObject({
      right: {},
    });
    expect(recordEdit(empty, { ids: ["k"], text: "😀".repeat(501), catalogue })).toEqual({
      left: "Text is longer than 500 characters",
    });
  });
});

/** The request the middleware reads: a POST whose body arrives as `data` events. */
type FakeRequest = EventEmitter & { method: string };

/** The response the middleware writes to; `end` is where the test learns the status. */
interface FakeResponse {
  statusCode: number;
  setHeader: () => void;
  end: () => void;
}

/** Vite calls the middleware with (request, response); typed as a tuple so the fake takes one parameter. */
type MiddlewareHandler = (...args: [FakeRequest, FakeResponse]) => void;

/** The part of Vite's server the plugin touches: its middleware registry and module graph. */
interface FakeServer {
  middlewares: { use: (...args: [string, MiddlewareHandler]) => void };
  moduleGraph: { getModulesByFile: () => undefined; invalidateModule: () => void };
}

/** Narrows the plugin's `configureServer` hook, which Vite types as a function or an object. */
function isServerHook(hook: unknown): hook is (server: FakeServer) => void {
  return typeof hook === "function";
}

/** An in-memory stand-in for the file calls: `texts` holds files by path. */
function memoryFiles(initial: Map<string, string>): EditsFiles & { texts: Map<string, string> } {
  const texts = initial;
  return {
    texts,
    exists: (path) => texts.has(path),
    readFile: (path) => {
      const text = texts.get(path);
      if (text === undefined) throw new Error(`not a readable file: ${path}`);
      return text;
    },
    writeFile: (file) => {
      texts.set(file.path, file.text);
    },
    rename: (move) => {
      const text = texts.get(move.source);
      if (text === undefined) throw new Error(`not a readable file: ${move.source}`);
      texts.delete(move.source);
      texts.set(move.target, text);
    },
  };
}

/** Posts `chunks` as the body and returns the status and the edits file left in memory. */
async function postBody(chunks: Buffer[]): Promise<{ status: number; edits: unknown }> {
  const webRoot = "/repo/apps/web";
  const enPath = join(webRoot, "src", "copy", "en.json");
  const editsPath = join("/repo", ".copy-edits.json");
  const files = memoryFiles(
    new Map([
      [enPath, JSON.stringify({ k: { text: "Cafe" } })],
      [editsPath, JSON.stringify(empty)],
    ]),
  );

  const plugin: EditsPlugin = copyEditsPlugin({ editsFile: undefined, files });
  plugin.configResolved({ root: webRoot });
  let handler: MiddlewareHandler | undefined;
  const server: FakeServer = {
    middlewares: {
      use: (...args) => {
        handler = args[1];
      },
    },
    moduleGraph: { getModulesByFile: () => undefined, invalidateModule: () => undefined },
  };
  if (!isServerHook(plugin.configureServer)) throw new Error("no configureServer hook");
  plugin.configureServer(server);

  const request: FakeRequest = Object.assign(new EventEmitter(), { method: "POST" });
  const status = await new Promise<number>((done) => {
    const response: FakeResponse = {
      statusCode: 200,
      setHeader: () => undefined,
      end: () => done(response.statusCode),
    };
    handler?.(request, response);
    for (const chunk of chunks) request.emit("data", chunk);
    request.emit("end");
  });
  const saved = files.texts.get(editsPath);
  return { status, edits: JSON.parse(saved ?? "null")?.edits };
}

describe("POST body decoding", () => {
  // #1184: a multibyte character split across two chunks must decode whole.
  test("saves a 2-byte character split between two chunks as typed", async () => {
    const bytes = Buffer.from(JSON.stringify({ ids: ["k"], text: "Café" }), "utf8");
    const splitAt = bytes.indexOf(0xc3) + 1;
    const result = await postBody([bytes.subarray(0, splitAt), bytes.subarray(splitAt)]);
    expect(result).toEqual({ status: 200, edits: { k: { old: "Cafe", new: "Café" } } });
  });
});

describe("saved edits follow en.json", () => {
  // #1146: a saved edit's `old` is the catalogue text at save time, so a later en.json change wins.
  test("a saved edit does not hide a later en.json change", () => {
    const saved = recordEdit(empty, {
      ids: ["greet"],
      text: "Hi",
      catalogue: { greet: { text: "Hello" } },
    });
    if (!("right" in saved)) throw new Error(saved.left);
    expect(applyEdits({ greet: { text: "Yo" } }, saved.right)).toEqual({ greet: { text: "Yo" } });
  });

  test("saving the current en.json text removes the saved edit", () => {
    const saved = recordEdit(empty, {
      ids: ["greet"],
      text: "Hi",
      catalogue: { greet: { text: "Hello" } },
    });
    if (!("right" in saved)) throw new Error(saved.left);
    const reverted = recordEdit(saved.right, {
      ids: ["greet"],
      text: "Hey",
      catalogue: { greet: { text: "Hey" } },
    });
    expect(reverted).toEqual({ right: { version: 1, edits: {} } });
  });
});
