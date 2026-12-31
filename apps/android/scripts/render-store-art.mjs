/**
 * Renders the Play Store icon (512x512) and feature graphic (1024x500) PNGs from
 * their SVG sources, using the Playwright Chromium the e2e suite already installs.
 * The graphic's text is set in the Inter files of the design repo, so it looks the same on every
 * machine and matches the screenshots. Usage: render-store-art.mjs [design repo, default ../design]
 */
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const imagesDir = resolve(repoRoot, "apps/android/fastlane/metadata/android/en-US/images");

/**
 * @typedef {object} FontFaceOptions
 * @property {string} file
 * @property {number} weight
 */

/**
 * @param {string} designRepo
 * @param {FontFaceOptions} options
 */
function fontFace(designRepo, options) {
  const path = resolve(repoRoot, designRepo, "plugins/store-listing/page/fonts", options.file);
  const base64 = readFileSync(path).toString("base64");
  return `@font-face{font-family:Inter;font-weight:${options.weight};src:url(data:font/woff2;base64,${base64})}`;
}

/**
 * Play wants the icon as a 32-bit PNG (with alpha). Page screenshots drop the alpha
 * channel of an opaque image, so the icon is encoded through a canvas instead.
 */
async function renderIcon(browser) {
  const svg = readFileSync(resolve(imagesDir, "icon.svg"), "utf8");
  const page = await browser.newPage();
  const dataUrl = await page.evaluate(async (source) => {
    const icon = new Image();
    icon.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await icon.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: 512, height: 512 });
    canvas.getContext("2d").drawImage(icon, 0, 0, 512, 512);
    return canvas.toDataURL("image/png");
  }, svg);
  writeFileSync(resolve(imagesDir, "icon.png"), Buffer.from(dataUrl.split(",")[1], "base64"));
}

/**
 * @typedef {object} FeatureGraphicOptions
 * @property {string} designRepo
 */

/**
 * Play wants the feature graphic as a 24-bit PNG (no alpha).
 * @param {import("@playwright/test").Browser} browser
 * @param {FeatureGraphicOptions} options
 */
async function renderFeatureGraphic(browser, options) {
  const medium = fontFace(options.designRepo, { file: "Inter-Medium.woff2", weight: 500 });
  const bold = fontFace(options.designRepo, { file: "Inter-Bold.woff2", weight: 700 });
  const source = readFileSync(resolve(imagesDir, "featureGraphic.svg"), "utf8");
  const svg = source.replaceAll(/href="([^"]+\.jpg)"/g, (_match, photo) => {
    const base64 = readFileSync(resolve(imagesDir, photo)).toString("base64");
    return `href="data:image/jpeg;base64,${base64}"`;
  });
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 } });
  await page.setContent(`<style>${medium}${bold}*{margin:0}</style>${svg}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: resolve(imagesDir, "featureGraphic.png") });
}

async function main() {
  const designRepo = process.argv[2] ?? "../design";
  const browser = await chromium.launch();
  try {
    await renderIcon(browser);
    await renderFeatureGraphic(browser, { designRepo });
  } finally {
    await browser.close();
  }
}

await main();
