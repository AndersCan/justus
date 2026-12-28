import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectFile } from "@mantaq/inspect";
import { machinesShownTwice } from "./flows/machine-pages.ts";
import { expect, test } from "vite-plus/test";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const manifest: Record<string, string[]> = JSON.parse(
  readFileSync(join(root, "docs/flows/manifest.json"), "utf8"),
);
const listed = Object.values(manifest).flat();

function machineFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : machineFiles(path);
    return entry.name.endsWith("-machine.ts") ? [relative(root, path)] : [];
  });
}

test("every machine file is in the flows manifest", () => {
  const found = ["apps/web/src", "apps/backend/src"].flatMap((dir) =>
    machineFiles(join(root, dir)),
  );
  expect(found.filter((file) => !listed.includes(file))).toEqual([]);
});

test("every manifest path exists", () => {
  expect(listed.filter((file) => !existsSync(join(root, file)))).toEqual([]);
});

test("no manifest path is listed twice", () => {
  const twice = listed.filter((file, i) => listed.indexOf(file) !== i);
  expect(twice).toEqual([]);
});

test("every manifest file is shown on its feature page", () => {
  const missing = Object.entries(manifest).flatMap(([feature, files]) => {
    const page = readFileSync(join(root, "docs/site/src/content/docs", `${feature}.mdx`), "utf8");
    return files.filter((file) => !page.includes(`src="${file}"`));
  });
  expect(missing).toEqual([]);
});

test("no page shows a machine twice", () => {
  const twice = machinesShownTwice(join(root, "docs/site/src/content/docs"));
  expect(twice).toEqual([]);
});

/** The pages that may name no state. */
const STATELESS = new Set(["flows", "internals", "whole-app", "two-designs"]);

/** The ids of the machines a file declares. */
function machineNames(text: string): string[] {
  return [...text.matchAll(/\bmachine\(\s*"([A-Za-z]+)"/g)].map(([, id]) => id);
}

/** The state ids of the machines, by machine id. Only the text names them all at once; running every machine for it takes a minute. */
function statesByMachine(): Map<string, Set<string>> {
  const statesOf = new Map<string, Set<string>>();
  for (const file of listed) {
    const text = readFileSync(join(root, file), "utf8");
    const states = [...text.matchAll(/\bstate\(\s*"([A-Za-z]+)"/g)].map(([, state]) => state);
    for (const id of machineNames(text)) statesOf.set(id, new Set(states));
  }
  return statesOf;
}

test("every state a page names exists, and journey pages name some", async () => {
  const statesOf = statesByMachine();
  /** For a machine whose states the text does not name: this one runs it. */
  async function readStates(id: string): Promise<Set<string> | undefined> {
    const file = listed.find((one) =>
      readFileSync(join(root, one), "utf8").includes(`machine("${id}"`),
    );
    if (file === undefined) return undefined;
    const { machines } = await inspectFile(join(root, file), { fuzz: false });
    for (const machine of machines) {
      statesOf.set(machine.id, new Set(machine.states.map((state) => state.id)));
    }
    return statesOf.get(id);
  }
  const problems: string[] = [];
  for (const key of ["flows", ...Object.keys(manifest)]) {
    const page = readFileSync(join(root, "docs/site/src/content/docs", `${key}.mdx`), "utf8");
    const cited = [...page.matchAll(/`([a-z][A-Za-z]*)\.([a-z][A-Za-z]*)`/g)];
    for (const [, id, state] of cited) {
      let states = statesOf.get(id);
      if (states !== undefined && !states.has(state)) states = await readStates(id);
      if (states === undefined) problems.push(`${key}: ${id}.${state}: no machine ${id}`);
      else if (!states.has(state)) {
        problems.push(`${key}: ${id}.${state}: ${id} has ${[...states].join(", ")}`);
      }
    }
    if (!STATELESS.has(key) && cited.length === 0) problems.push(`${key}: names no state`);
  }
  expect(problems).toEqual([]);
}, 300_000);

test("pages link inside the site, not to anderscan.github.io/justus", () => {
  const dir = join(root, "docs/site/src/content/docs");
  const found: string[] = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".mdx"))) {
    readFileSync(join(dir, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (line.includes("https://anderscan.github.io/justus/") || line.includes('"/justus/')) {
          found.push(`${file}:${i + 1}`);
        }
      });
  }
  expect(found).toEqual([]);
});

test("every walk link in sharing-flows.md is named after its run", () => {
  const flows = readFileSync(join(root, "docs/design/sharing-flows.md"), "utf8");
  const walks = flows.slice(flows.indexOf("\n## Walks")).split(/\n## /)[1] ?? "";
  const links = [
    ...walks.matchAll(/\[([^\]]+)\]\((https:\/\/anderscan\.github\.io\/justus\/[^)]*)\)/g),
  ];
  expect(links.length).toBeGreaterThan(0);
  expect(
    links
      .filter(([, text, href]) => new URL(href).searchParams.get("run") !== text)
      .map(([, text]) => text),
  ).toEqual([]);
});

test("every walk link in sharing-flows.md names a machine and carries no step trace", () => {
  const flows = readFileSync(join(root, "docs/design/sharing-flows.md"), "utf8");
  const walks = flows.slice(flows.indexOf("\n## Walks")).split(/\n## /)[1] ?? "";
  const links = [
    ...walks.matchAll(/\[([^\]]+)\]\((https:\/\/anderscan\.github\.io\/justus\/[^)]*)\)/g),
  ];
  expect(links.length).toBeGreaterThan(0);
  expect(
    links
      .filter(([, , href]) => {
        const params = new URL(href).searchParams;
        return !params.get("machine") || !params.get("run") || params.has("step");
      })
      .map(([, text]) => text),
  ).toEqual([]);
});

test("every machine with more than one state has a recorded walk", async () => {
  const problems: string[] = [];
  for (const file of listed) {
    const runsDir = join(root, dirname(file), "__runs__");
    const walked = new Set<string>();
    if (existsSync(runsDir)) {
      for (const name of readdirSync(runsDir).filter((f) => f.endsWith(".json"))) {
        const runs: Record<string, unknown[]> = JSON.parse(
          readFileSync(join(runsDir, name), "utf8"),
        );
        for (const [id, list] of Object.entries(runs)) {
          if (Array.isArray(list) && list.length > 0) walked.add(id);
        }
      }
    }
    // Running a machine file takes about a second, so only for one whose machine has no walk.
    const named = machineNames(readFileSync(join(root, file), "utf8"));
    if (named.length > 0 && named.every((id) => walked.has(id))) continue;
    const loaded = await inspectFile(join(root, file), { fuzz: false });
    for (const machine of loaded.machines) {
      const states = machine.states.filter((state) => !state.id.startsWith("__"));
      if (states.length > 1 && !walked.has(machine.id)) {
        problems.push(
          `${file}: ${machine.id} has no recorded walk. Add a top-level test through recordRuns in a test file next to it (AGENTS.md "Designing with the AI").`,
        );
      }
    }
  }
  expect(problems).toEqual([]);
}, 120_000);
