/** Every order of what three people can do with one album, on the photo store the app runs. */
import { expect, it } from "vite-plus/test";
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

/** Deeper than this is for a run by hand: `ALBUM_SEARCH_DEPTH=6`. */
const DEPTH = Number(process.env["ALBUM_SEARCH_DEPTH"] ?? 3);
const RUNS_AT_ONCE = Number(process.env["ALBUM_SEARCH_RUNS"] ?? 64);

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

interface Search {
  name: string;
  options: WorldOptions;
  kills: readonly Step[];
}

it.each<Search>([
  {
    name: "with every message",
    options: { doraHearsOutNotes: true, isBenIn: false },
    kills: KILLED_STEPS,
  },
  {
    name: "with only the lists to tell Dora",
    options: { doraHearsOutNotes: false, isBenIn: false },
    kills: [],
  },
  {
    name: "from an album that Ben is in",
    options: { doraHearsOutNotes: true, isBenIn: true },
    kills: KILLED_STEPS,
  },
  {
    name: "with an album of Ben's that lists the same drives",
    options: { doraHearsOutNotes: true, isBenIn: true, hasBensOwnAlbum: true },
    kills: [],
  },
  {
    name: "from v0.6.0",
    options: { doraHearsOutNotes: true, isBenIn: true, isFromOldVersion: true },
    kills: KILLED_STEPS,
  },
  {
    name: "from v0.6.0, with a Ben that Ada cannot name",
    options: {
      doraHearsOutNotes: true,
      isBenIn: true,
      isFromOldVersion: true,
      isBenUnknown: true,
    },
    kills: KILLED_STEPS,
  },
])(
  "no phone gives the album to somebody outside it, or refuses somebody in it, $name",
  async ({ options, kills }) => {
    const seen = new Set<string>();
    const found: string[] = [];
    let runs = 0;
    let paths: Step[][] = STEPS.map((step) => [step]);
    for (let depth = 1; depth <= DEPTH && paths.length > 0; depth += 1) {
      const outcomes = await walkAll(paths, options);
      runs += outcomes.length;
      const next: Step[][] = [];
      for (const outcome of outcomes) {
        if (outcome.kind === "wrong") {
          found.push(`${outcome.path.map(nameOf).join(" > ")}: ${outcome.wrong.join("; ")}`);
        }
        if (outcome.kind !== "place" || seen.has(outcome.place)) continue;
        seen.add(outcome.place);
        // One kill per order: two of them multiply the runs by a hundred.
        const wasKilled = outcome.path.some((step) => typeof step !== "string");
        const steps: Step[] = wasKilled ? [...STEPS] : [...STEPS, ...kills];
        next.push(...steps.map((step) => [...outcome.path, step]));
      }
      process.stderr.write(
        `depth ${depth}: ${runs} runs, ${seen.size} places, ${found.length} wrong\n`,
      );
      paths = next;
    }
    expect(found).toEqual([]);
  },
  3_600_000,
);
