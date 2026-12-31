/**
 * Renders the picture a chat shows for an invite link (docs/site/public/join/preview.png) from the
 * album drawing of the join page and the wordmark. The output is committed; rerun after changing
 * either: node scripts/render-join-preview.mjs
 */
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/**
 * @typedef {object} CutOptions
 * @property {string} html the join page
 * @property {RegExp} pattern what to cut from it
 */

/**
 * The first match in the join page, or undefined: the page is ours, so a miss means it was renamed.
 * @param {CutOptions} options
 * @returns {string | undefined}
 */
function cut(options) {
  return options.pattern.exec(options.html)?.[0];
}

async function main() {
  const html = readFileSync(path.join(root, "docs/site/public/join/index.html"), "utf8");
  const wordmark = readFileSync(path.join(root, "assets/brand/justus-wordmark-dark.svg"), "utf8");
  const symbols = cut({ html, pattern: /<defs>[\s\S]*?<\/defs>/ });
  const scene = cut({ html, pattern: /<svg class="scene album"[\s\S]*?<\/svg>/ });
  if (symbols === undefined || scene === undefined) {
    process.exitCode = 1;
    console.error("The join page has no <defs> or no album scene: it was renamed.");
    return;
  }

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
}

await main();
