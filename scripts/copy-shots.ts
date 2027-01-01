import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";
import {
  CORAL,
  assignScreens,
  boardFor,
  boardIndex,
  boardText,
  indexRow,
  leafLines,
  parseArgs,
  selectEntries,
  unreachableReason,
} from "./copy-shots-lib.ts";
import type { Board, BoardLine, Catalogue, IndexRow, TextNode } from "./copy-shots-lib.ts";

/**
 * Captures a 2x screenshot per catalogue entry, outlining its data-copy-id element, into test-results/copy-shots/<id>.png with index.json. Each screen also gets <screen>.png, <screen>.txt and index.md. Boots the stack from scripts/e2e-server.ts. Unreachable entries are listed with the reason; --assign rewrites each entry's screen from the scenarios that render. Run with pnpm copy:shots [--status draft] [--id <id>] [--assign].
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const enPath = join(root, "apps/web/src/copy/en.json");
const outDir = join(root, "test-results/copy-shots");
const BASE = "http://127.0.0.1:8090";
// No sample album: a phone with an album skips the intro, so the welcome screens live here.
const EMPTY_BASE = "http://127.0.0.1:8091";

interface Scenario {
  fresh?: boolean;
  at?: RegExp;
  open: (page: Page) => Promise<unknown>;
}

/**
 * Each scenario opens a page and returns once it has settled. `fresh` skips the welcome-seen flag
 * and runs on the empty worklet. `at` is the route the page must end on, so a scenario that gets
 * redirected fails instead of saving the wrong screen.
 */
const scenarios: Record<string, Scenario> = {
  welcome: { fresh: true, at: /\/welcome$/, open: (page) => page.goto("/welcome") },
  "welcome-card-2": {
    fresh: true,
    at: /\/welcome$/,
    open: (page) => welcomeStep(page, { taps: 1 }),
  },
  "welcome-name": { fresh: true, at: /\/welcome$/, open: (page) => welcomeStep(page, { taps: 3 }) },
  "welcome-start": {
    fresh: true,
    at: /\/welcome$/,
    open: async (page) => {
      await welcomeStep(page, { taps: 3 });
      await page.getByLabel("Your name").fill("Sam");
      await page.locator("button.ui-btn-primary[type=submit]").click();
      await page.locator('[data-copy-id="welcome.start_sharing"]').waitFor({ timeout: 10_000 });
    },
  },
  "start-album": {
    open: async (page) => {
      await settle(page, { path: "/albums" });
      await page
        .getByRole("button", { name: /new album/i })
        .first()
        .click();
      await page.locator('[data-copy-id^="start_album."]').first().waitFor({ timeout: 10_000 });
    },
  },
  gallery: { open: (page) => settle(page, { path: "/", ready: "figure img" }) },
  lightbox: {
    open: async (page) => {
      await settle(page, { path: "/", ready: "figure img" });
      await page.locator("figure img").first().click();
      await page.locator('[data-copy-id^="lightbox."]').first().waitFor({ timeout: 10_000 });
    },
  },
  albums: { open: (page) => settle(page, { path: "/albums" }) },
  "album-photos": { open: firstAlbum },
  sharing: { open: (page) => settle(page, { path: "/sharing", ready: "[data-paste]" }) },
  album: {
    open: async (page) => {
      await firstAlbum(page);
      await page.locator("[data-people-link]").click();
      await page.waitForURL(/\/sharing\/.+/);
    },
  },
  join: { open: (page) => page.goto("/join") },
  "not-found": { at: /\/nope$/, open: (page) => page.goto("/nope") },
  settings: { open: (page) => page.goto("/settings") },
  peers: { open: (page) => page.goto("/peers") },
  help: { open: (page) => page.goto("/help") },
};

async function firstAlbum(page: Page) {
  await settle(page, { path: "/albums", ready: "[data-album-card]" });
  await page.locator("[data-album-card]").first().click();
  await page.waitForURL(/\/albums\/.+/);
}

interface WelcomeStepOptions {
  taps: number;
}

/** Opens the welcome flow and taps Next `taps` times. */
async function welcomeStep(page: Page, options: WelcomeStepOptions) {
  await page.goto("/welcome");
  for (let i = 0; i < options.taps; i++) {
    const next = page.locator("button.ui-btn-primary[type=button]");
    if ((await next.count()) === 0) throw new Error(`welcome: no primary button at tap ${i + 1}`);
    await next.click({ force: true });
    await page.waitForTimeout(300);
  }
}

interface SettleOptions {
  path: string;
  ready?: string;
}

async function settle(page: Page, options: SettleOptions) {
  await page.goto(options.path);
  if (options.ready) await page.locator(options.ready).first().waitFor({ timeout: 20_000 });
}

function idsOnPage(page: Page) {
  return page.evaluate(() => [
    ...new Set(
      [...document.querySelectorAll<HTMLElement>("[data-copy-id]")].map(
        (n) => n.dataset.copyId ?? "",
      ),
    ),
  ]);
}

/** Visible text of the screen: each leaf element with a copy id, in page order. */
async function visibleText(page: Page): Promise<BoardLine[]> {
  const nodes: TextNode[] = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("[data-copy-id]")].map((el) => ({
      text: el.innerText,
      id: el.dataset.copyId ?? "",
      visible: el.getClientRects().length > 0,
      hasIdChild: el.querySelector("[data-copy-id]") !== null,
    })),
  );
  return leafLines(nodes);
}

async function startServer(): Promise<ChildProcess> {
  const server = spawn("node", [join(root, "scripts/e2e-server.ts")], {
    cwd: root,
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  });
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const up = await fetch(`${BASE}/index.html`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return server;
    await new Promise((r) => setTimeout(r, 500));
  }
  if (server.pid !== undefined) process.kill(-server.pid);
  throw new Error("the e2e server did not come up");
}

interface ScenarioRun<T> {
  name: string;
  work: (page: Page) => Promise<T>;
}

/** One scenario at a time: the backend serves one page socket. */
async function inScenario<T>(browser: Browser, options: ScenarioRun<T>): Promise<T> {
  const { name, work } = options;
  const { fresh, open, at } = scenarios[name];
  const context = await browser.newContext({
    baseURL: fresh ? EMPTY_BASE : BASE,
    deviceScaleFactor: 2,
    viewport: { width: 420, height: 900 },
    storageState: fresh ? { cookies: [], origins: [] } : join(root, "e2e/welcome-seen.json"),
  });
  try {
    const page = await context.newPage();
    await open(page);
    await page.waitForTimeout(500);
    if (at && !at.test(new URL(page.url()).pathname)) {
      throw new Error(`${name}: ended on ${page.url()}, expected ${at}`);
    }
    return await work(page);
  } finally {
    await context.close();
  }
}

interface ShotEntry {
  id: string;
}

async function shoot(page: Page, entry: ShotEntry) {
  const target = page.locator(`[data-copy-id="${entry.id}"]`).first();
  if ((await target.count()) === 0) return { reason: "the element is not on the screen" };
  await target.scrollIntoViewIfNeeded().catch(() => {});
  if (!(await target.isVisible())) return { reason: "the element is on the screen but hidden" };
  const png = join(outDir, `${entry.id}.png`);
  await target.evaluate((el: HTMLElement, color: string) => {
    el.dataset.copyPrev = el.style.outline;
    el.style.outline = `2px solid ${color}`;
    el.style.outlineOffset = "2px";
  }, CORAL);
  await page.screenshot({ path: png });
  await target.evaluate((el: HTMLElement) => {
    el.style.outline = el.dataset.copyPrev ?? "";
  });
  return { png };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`copy:shots: ${args.error}`);
    process.exit(2);
  }
  const catalogue: Catalogue = JSON.parse(readFileSync(enPath, "utf8"));
  const entries = selectEntries(catalogue, args);
  if (entries.length === 0) {
    console.error("copy:shots: no catalogue entry matches");
    process.exit(2);
  }

  const server = await startServer();
  const browser = await chromium.launch();
  try {
    if (args.assign) {
      const seen: Record<string, Set<string>> = {};
      for (const name of Object.keys(scenarios)) {
        seen[name] = new Set(await inScenario(browser, { name, work: idsOnPage }));
      }
      writeFileSync(enPath, `${JSON.stringify(assignScreens(catalogue, seen), null, 2)}\n`);
      console.log("copy:shots: screens assigned in en.json");
      return;
    }

    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    const rows = new Map<string, IndexRow>();
    const boards: Board[] = [];
    const byScreen = Map.groupBy(
      entries.filter((e) => e.screen in scenarios),
      (e) => e.screen,
    );
    for (const [name, group] of byScreen) {
      await inScenario(browser, {
        name,
        work: async (page) => {
          const shown = new Set(await idsOnPage(page));
          for (const entry of group) {
            const reason = unreachableReason(entry, { scenarios, shown: shown.has(entry.id) });
            rows.set(entry.id, indexRow(entry, reason ? { reason } : await shoot(page, entry)));
          }
          await page.screenshot({ path: join(outDir, `${name}.png`) });
          writeFileSync(join(outDir, `${name}.txt`), boardText(await visibleText(page)));
          const path = new URL(page.url()).pathname;
          boards.push(boardFor(name, { path, scenario: scenarios[name] }));
        },
      });
    }
    const index = entries.map(
      (e) =>
        rows.get(e.id) ??
        indexRow(e, { reason: unreachableReason(e, { scenarios, shown: false }) }),
    );
    writeFileSync(join(outDir, "index.md"), boardIndex(boards));
    writeFileSync(join(outDir, "index.json"), `${JSON.stringify(index, null, 2)}\n`);
    const shot = index.filter((r) => r.png !== "not reachable").length;
    console.log(`copy:shots: ${shot} shots, ${index.length - shot} not reachable → ${outDir}`);
  } finally {
    await browser.close();
    if (server.pid !== undefined) process.kill(-server.pid);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
