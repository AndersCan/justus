/**
 * Shared body of the album-search tests, one scenario per `album-search.<scenario>.test.ts`.
 * To add a scenario, copy one of those files and change its name, options and kills.
 */
import { expect } from "vite-plus/test";
import {
  ALBUM_SEARCH_DEPTH as DEPTH,
  ALBUM_SEARCH_RUNS as RUNS_AT_ONCE,
} from "../config/album-search.ts";
import {
  closeAlbumWorld,
  doStep,
  KILLED_STEPS,
  nameOf,
  openAlbumWorld,
  placeOf,
  type Step,
  STEPS,
  type WorldOptions,
} from "./album-world.ts";

/** The title every scenario file passes to `it.each`, with `$name` filled in. */
export const SEARCH_TITLE =
  "no phone gives the album to somebody outside it, or refuses somebody in it, $name";

/** The timeout every scenario file passes to `it.each`. */
export const SEARCH_TIMEOUT_MS = 3_600_000;

export interface Search {
  name: string;
  options: WorldOptions;
  kills: readonly Step[];
}

type Outcome =
  | { kind: "impossible" }
  | { kind: "wrong"; path: Step[]; wrong: string[] }
  | { kind: "place"; path: Step[]; place: string };

async function walk(path: Step[], options: WorldOptions): Promise<Outcome> {
  const world = await openAlbumWorld(options);
  try {
    for (const step of path) {
      const result = await doStep(world, step);
      if (!result.isPossible) return { kind: "impossible" };
      if (result.wrong.length > 0) return { kind: "wrong", path, wrong: result.wrong };
    }
    return { kind: "place", path, place: placeOf(world) };
  } finally {
    await closeAlbumWorld(world);
  }
}

async function walkAll(paths: Step[][], options: WorldOptions): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  const waiting = [...paths];
  async function work(): Promise<void> {
    for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
      outcomes.push(await walk(path, options));
    }
  }
  await Promise.all(Array.from({ length: RUNS_AT_ONCE }, work));
  return outcomes;
}

/** Runs one scenario's search to the depth limit and expects no wrong outcome. */
export async function searchScenario(search: Search): Promise<void> {
  const seen = new Set<string>();
  const found: string[] = [];
  let runs = 0;
  let paths: Step[][] = STEPS.map((step) => [step]);
  for (let depth = 1; depth <= DEPTH && paths.length > 0; depth += 1) {
    const outcomes = await walkAll(paths, search.options);
    runs += outcomes.length;
    const next: Step[][] = [];
    for (const outcome of outcomes) {
      if (outcome.kind === "wrong") {
        const names = outcome.path.map(nameOf).join(" > ");
        const reasons = outcome.wrong.join("; ");
        found.push(`${names}: ${reasons}`);
      }
      if (outcome.kind !== "place" || seen.has(outcome.place)) continue;
      seen.add(outcome.place);
      // One kill per order: two of them multiply the runs by a hundred.
      const wasKilled = outcome.path.some((step) => typeof step !== "string");
      const steps: Step[] = wasKilled ? [...STEPS] : [...STEPS, ...search.kills];
      next.push(...steps.map((step) => [...outcome.path, step]));
    }
    const line = `depth ${depth}: ${runs} runs, ${seen.size} places, ${found.length} wrong\n`;
    process.stderr.write(line);
    paths = next;
  }
  expect(found).toEqual([]);
}
