import { describe, expect, test } from "vite-plus/test";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyEdits,
  copyEditsPlugin,
  type EditsFile,
  type EditsPlugin,
  recordEdit,
} from "./copy-edits-plugin.ts";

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

/** Drives the plugin's `/__copy-edits` middleware with a request whose body arrives in `chunks`. */
async function postBody(chunks: Buffer[]): Promise<{ status: number; saved: string }> {
  const root = mkdtempSync(join(tmpdir(), "copy-edits-fix-"));
  try {
    const webRoot = join(root, "apps", "web");
    mkdirSync(join(webRoot, "src", "copy"), { recursive: true });
    const enPath = join(webRoot, "src", "copy", "en.json");
    writeFileSync(enPath, JSON.stringify({ k: { text: "Cafe" } }));
    const editsPath = join(root, ".copy-edits.json");
    writeFileSync(editsPath, JSON.stringify(empty));

    const plugin: EditsPlugin = copyEditsPlugin({ editsFile: undefined });
    plugin.configResolved({ root: webRoot });
    let handler: ((request: unknown, response: unknown) => void) | undefined;
    const server = {
      middlewares: {
        use: (_path: string, fn: (request: unknown, response: unknown) => void) => {
          handler = fn;
        },
      },
      moduleGraph: { getModulesByFile: () => undefined, invalidateModule: () => undefined },
    };
    (plugin.configureServer as unknown as (server: unknown) => void)(server);

    const request = new EventEmitter() as EventEmitter & { method: string };
    request.method = "POST";
    const answer = await new Promise<{ status: number }>((done) => {
      const response = {
        statusCode: 0,
        setHeader: () => undefined,
        end: () => done({ status: response.statusCode }),
      };
      handler?.(request, response);
      for (const chunk of chunks) request.emit("data", chunk);
      request.emit("end");
    });
    return { status: answer.status, saved: readFileSync(editsPath, "utf8") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("POST body decoding", () => {
  // #1184: a multibyte character split across two chunks must decode whole.
  test("saves a 2-byte character split between two chunks as typed", async () => {
    const bytes = Buffer.from(JSON.stringify({ ids: ["k"], text: "Café" }), "utf8");
    const splitAt = bytes.indexOf(0xc3) + 1;
    const result = await postBody([bytes.subarray(0, splitAt), bytes.subarray(splitAt)]);
    expect(result.status).toBe(200);
    expect(JSON.parse(result.saved).edits.k.new).toBe("Café");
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
