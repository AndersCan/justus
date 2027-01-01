/** Pure helpers for `pnpm copy:shots`: which catalogue entries to shoot and what the index says. */

export const CORAL = "#ff6b5b";

export interface CatalogueEntry {
  text: string;
  status: string;
  where: string;
  who: string;
  screen: string;
}

export type Catalogue = Record<string, CatalogueEntry>;

export interface ParseArgsResult {
  status?: string;
  id?: string;
  assign: boolean;
  error?: string;
}

export interface ShotResult {
  png?: string;
  reason?: string;
}

export interface IndexRow {
  id: string;
  text: string;
  where: string;
  who: string;
  png: string;
  reason?: string;
}

/** Reads `--status <s>` and `--id <id>` (and the `--assign` flag). Unknown flags are an error. */
export function parseArgs(argv: string[]): ParseArgsResult {
  const out: ParseArgsResult = {
    status: undefined,
    id: undefined,
    assign: false,
    error: undefined,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--assign") out.assign = true;
    else if (a === "--status" || a === "--id") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) return { ...out, error: `${a} needs a value` };
      if (a === "--status") out.status = v;
      else out.id = v;
    } else return { ...out, error: `unknown argument ${a}` };
  }
  if (out.status !== undefined && out.status !== "draft" && out.status !== "approved") {
    return { ...out, error: "--status is draft or approved" };
  }
  return out;
}

export interface SelectOptions {
  status?: string;
  id?: string;
}

/** Entries to shoot, in catalogue order. */
export function selectEntries(catalogue: Catalogue, options: SelectOptions) {
  const { status, id } = options;
  return Object.entries(catalogue)
    .filter(
      ([key, e]) =>
        (status === undefined || e.status === status) && (id === undefined || key === id),
    )
    .map(([key, e]) => ({ id: key, ...e }));
}

/** The text a person reads, with placeholders shown as written. */
export function indexRow(entry: CatalogueEntry & { id: string }, result: ShotResult): IndexRow {
  const base = { id: entry.id, text: entry.text, where: entry.where, who: entry.who };
  return result.png === undefined
    ? { ...base, png: "not reachable", reason: result.reason }
    : { ...base, png: result.png };
}

export interface UnreachableOptions {
  scenarios: Record<string, unknown>;
  shown: boolean;
}

export interface ScreenRef {
  screen: string;
}

/** Why an entry has no shot when it has no scenario, or the scenario never showed it. */
export function unreachableReason(
  entry: ScreenRef,
  options: UnreachableOptions,
): string | undefined {
  const { scenarios, shown } = options;
  if (entry.screen === "") return "no screen scenario shows it yet";
  if (!(entry.screen in scenarios)) return `unknown screen "${entry.screen}"`;
  if (!shown) return `screen "${entry.screen}" does not show it`;
  return undefined;
}

/** Sets each entry's `screen` to the first scenario that showed it; entries nobody showed keep "". */
export function assignScreens(catalogue: Catalogue, seen: Record<string, Set<string>>): Catalogue {
  const next: Catalogue = {};
  for (const [id, e] of Object.entries(catalogue)) {
    const screen = Object.entries(seen).find(([, ids]) => ids.has(id))?.[0] ?? "";
    next[id] = { ...e, screen };
  }
  return next;
}

export interface BoardLine {
  text: string;
  id: string;
}

/** A screen's visible text, one line per id: the words, then the id in braces. */
export function boardText(lines: BoardLine[]): string {
  let out = "";
  for (const line of lines) {
    const words = line.text.replace(/\s+/g, " ").trim();
    out += `${words} {${line.id}}\n`;
  }
  return out;
}

/** A copy-id element on the page, as the browser reports it. */
export interface TextNode extends BoardLine {
  visible: boolean;
  hasIdChild: boolean;
}

/** Visible leaf elements only (an element holding another copy id repeats its text), in page order. */
export function leafLines(nodes: TextNode[]): BoardLine[] {
  const lines: BoardLine[] = [];
  for (const node of nodes) {
    if (node.visible && !node.hasIdChild) lines.push({ text: node.text, id: node.id });
  }
  return lines;
}

export interface Board {
  screen: string;
  path: string;
  fresh: boolean;
}

export interface BoardForOptions {
  path: string;
  scenario: { fresh?: boolean };
}

/** The board for a screen shot at `options.path`; `fresh` is true only when its scenario is fresh. */
export function boardFor(screen: string, options: BoardForOptions): Board {
  return { screen, path: options.path, fresh: options.scenario.fresh === true };
}

/** index.md: per screen, the route the person reached and the files that show it. */
export function boardIndex(boards: Board[]): string {
  let out = "# Boards\n";
  for (const b of boards) {
    const start = b.fresh ? "on an empty worklet, from the welcome flow" : "on the sample album";
    out += `\n## ${b.screen}\n\n- Reached at \`${b.path}\` ${start}\n`;
    out += `- Files: \`${b.screen}.png\` (the screen), \`${b.screen}.txt\` (its visible text, ids in {braces})\n`;
  }
  return out;
}
