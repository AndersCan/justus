// Renders the picture a chat shows for an invite link (docs/site/public/join/preview.png) from the
// album drawing of the join page and the wordmark. The output is committed; rerun after changing
// either: node scripts/render-join-preview.mjs
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const html = readFileSync(path.join(root, "docs/site/public/join/index.html"), "utf8");
const wordmark = readFileSync(path.join(root, "assets/brand/justus-wordmark-dark.svg"), "utf8");

/** The first match in the join page; the page is ours, so a miss means it was renamed. */
function cut(pattern) {
  const found = pattern.exec(html)?.[0];
  if (found === undefined) throw new Error(`The join page has nothing like ${pattern}`);
  return found;
}

const symbols = cut(/<defs>[\s\S]*?<\/defs>/);
const scene = cut(/<svg class="scene album"[\s\S]*?<\/svg>/);

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<style>
  body { margin: 0; height: 630px; display: flex; align-items: center; background: #4b3fd6; }
  .mark { width: 400px; margin-left: 72px; } .mark svg { width: 100%; height: auto; }
  .scene { flex: 1; height: 540px; }
</style><svg width="0" height="0" style="position:absolute">${symbols}</svg>
<div class="mark">${wordmark}</div>${scene}`);
await page.screenshot({ path: path.join(root, "docs/site/public/join/preview.png") });
await browser.close();
