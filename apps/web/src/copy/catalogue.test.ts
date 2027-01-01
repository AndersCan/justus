import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import en from "./en.json";
import { parse, scanSource, walk, type Ast } from "./scan";

const SRC = join(import.meta.dirname, "..");

function sources(): string[] {
  const dirs = ["kid-mode", "views", "machines", "utils", "photo-calendar"];
  const files = dirs.flatMap((d) =>
    (readdirSync(join(SRC, d), { recursive: true }) as string[]).map((f) => join(d, f)),
  );
  return [...files, "main.ts"].filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts")).sort();
}

/** Text that is not for people: internal error codes, CSS, SVG, date-name tables. */
const NOT_COPY = [
  /^(Unknown device|New member)$/,
  /^no /,
  / returned no /,
  /^unknown error$/,
  /^invoke timeout$/,
  / is refused while Kid mode is on$/,
  /^friends: could not load$/,
  /^blocks: could not load$/,
  /^pictures: could not (load|save)$/,
  /^flags: could not load$/,
  /^flags: could not dismiss$/,
  /^flags: report acted on but not dismissed$/,
  /^flags: action on report failed$/,
  /^friends: could not read words$/,
  /^computers: could not ask$/,
  /^new phone: could not ask$/,
  /^deleted photos: could not ask$/,
  /^\[welcome\] own words unreadable$/,
  /^seen: could not (save|read)$/,
  /^joined line: could not clear$/,
  /^refresh: a list did not load$/,
  /^canvas unavailable$/,
  // The report under an error's Details: read by us, so the same in every language.
  /^\[(invite link|path)\]$/,
  /^(Error|Call|Time|Justus|Browser): \{\w+\}$/,
  // The report for support, for the same reason.
  /^Justus \{version\}$/,
  /^To: \{\w+\}$/,
  /^(Internet|Mobile data): \{\w+\}$/,
  /^\{day\} \{minute\} UTC$/,
  /^Peers: (couldn't read|none)$/,
  /^(This )?(person|computer)$/i,
  /^and \{more\} more$/,
  /^\{status\} \(before: \{before\}\)$/,
  /^gridMotion/,
  /^Internal error/,
  /^(January|February|March|April|May|June|July|August|September|October|November|December)$/,
  /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/,
  /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)$/,
  /^hsl\(/,
  /^translate\(/,
  /^aspect-ratio:/,
  /^\(prefers/,
  /^input, textarea/,
  /^wa-dropdown/,
  /^h-full/,
  /^\S+ w-full$/,
  /^animate-/,
  /^transition duration-/,
  /^hidden group/,
  /^hidden sm:block$/,
  /^peer-(dot|line|face)\b/,
  /^<|^\n\s+@keyframes/,
  /^Files$/,
  /^\[welcome\] lock status/,
];

type Use = { file: string; id: string; keys: string[] | null };

function usesIn(file: string, src: string): { uses: Use[]; dynamic: string[] } {
  const uses: Use[] = [];
  const dynamic: string[] = [];
  walk(parse(file, src), null, (n: Ast) => {
    if (n.type !== "CallExpression" || n.callee.type !== "Identifier") return;
    if (n.callee.name !== "copy" && n.callee.name !== "t") return;
    const [id, params] = n.arguments as Ast[];
    if (!id || id.type !== "Literal" || typeof id.value !== "string") {
      dynamic.push(file);
      return;
    }
    const keys =
      params === undefined
        ? []
        : params.type === "ObjectExpression"
          ? params.properties.map((p: Ast) => p.key.name ?? p.key.value)
          : null;
    uses.push({ file, id: id.value, keys });
  });
  return { uses, dynamic };
}

const placeholders = (text: string) =>
  [...new Set([...text.matchAll(/\{(\w+)(?:\?[^:}]*:[^}]*)?\}/g)].map((m) => m[1]))].sort();

const files = sources().map((f) => ({ file: f, src: readFileSync(join(SRC, f), "utf8") }));
const all = files.map((f) => usesIn(f.file, f.src));
const uses = all.flatMap((a) => a.uses);

describe("copy catalogue", () => {
  it("has a complete entry for every id", () => {
    const bad = Object.entries(en).filter(
      ([, e]) =>
        !e.text ||
        !e.where ||
        !e.who ||
        (e.status !== "draft" && e.status !== "approved") ||
        typeof e.screen !== "string",
    );
    expect(bad.map(([id]) => id)).toEqual([]);
  });

  it("names every id as a string literal", () => {
    expect(all.flatMap((a) => a.dynamic)).toEqual([]);
  });

  it("only uses ids that exist", () => {
    const missing = uses.filter((u) => !(u.id in en)).map((u) => `${u.file}: ${u.id}`);
    expect(missing).toEqual([]);
  });

  it("uses every id", () => {
    const used = new Set(uses.map((u) => u.id));
    // join_page.* lives in docs/site/public/join/join.js, pinned by scripts/join-page.test.ts
    const outside = (id: string) => id.startsWith("store.") || id.startsWith("join_page.");
    expect(Object.keys(en).filter((id) => !used.has(id) && !outside(id))).toEqual([]);
  });

  it("keeps the store listing files and their store.* entries in step", () => {
    const android = join(SRC, "../../android/fastlane/metadata/android/en-US");
    const ios = join(SRC, "../../ios/fastlane/metadata/en-US");
    const listing: Record<string, string[]> = {
      "store.title": [join(android, "title.txt"), join(ios, "name.txt")],
      "store.short_description": [join(android, "short_description.txt")],
      "store.app_store_promotional_text": [join(ios, "promotional_text.txt")],
      "store.full_description": [
        join(android, "full_description.txt"),
        join(ios, "description.txt"),
      ],
      "store.app_store_subtitle": [join(ios, "subtitle.txt")],
    };
    const text = (id: string) => (en as Record<string, { text: string }>)[id]?.text;
    const differs: string[] = [];
    for (const [id, paths] of Object.entries(listing)) {
      for (const path of paths) {
        if (text(id) !== readFileSync(path, "utf8").replace(/\r?\n$/, ""))
          differs.push(`${id}: ${path}`);
      }
    }
    expect(differs).toEqual([]);
    expect(Object.keys(en).filter((id) => id.startsWith("store.") && !(id in listing))).toEqual([]);
  });

  it("passes exactly the params each text asks for", () => {
    const wrong = uses
      .filter((u) => u.id in en)
      .filter((u) => {
        const want = placeholders((en as Record<string, { text: string }>)[u.id].text);
        return (
          u.keys === null || JSON.stringify([...new Set(u.keys)].sort()) !== JSON.stringify(want)
        );
      })
      .map((u) => `${u.file}: ${u.id}`);
    expect(wrong).toEqual([]);
  });

  it("leaves no English sentence in views, machines, utils or main", () => {
    const found = files.flatMap(({ file, src }) =>
      scanSource(file, src)
        .filter((f) => !NOT_COPY.some((r) => r.test(f.text)))
        .map(
          (f) =>
            `${relative(SRC, join(SRC, file))}:${src.slice(0, f.start).split("\n").length} ${f.text}`,
        ),
    );
    expect(found).toEqual([]);
  });
});
