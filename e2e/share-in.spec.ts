/**
 * A host hands the web app photos shared from another app: it writes a batch into the
 * worklet's inbox and nudges the page with `justus:shared`. The worklet lists the batch
 * and serves each original's bytes.
 *
 *   pnpm test:e2e e2e/share-in.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openAlbum, pngOf, runColour } from "./add-photos.js";
import { startAlbum } from "./album-pages.ts";
import { writeSharedBatch } from "./share-in-helper.js";
import { copyText } from "./copy.js";

const CACHE = resolve(".dev-e2e/cache");
const fixture = (n: string) => resolve("e2e/fixtures/share-in", n);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

test("photos shared from another app are listed and their bytes served", async ({ page }) => {
  const frames: string[] = [];
  page.on("websocket", (ws) =>
    ws.on("framereceived", (f) =>
      frames.push(
        typeof f.payload === "string" ? f.payload : Buffer.from(f.payload).toString("latin1"),
      ),
    ),
  );
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });

  const { id } = writeSharedBatch(CACHE, [
    { path: fixture("share-a.jpg"), name: "share-a.jpg" },
    { path: fixture("share-b.png"), name: "share-b.png" },
  ]);
  try {
    await page.evaluate(() => dispatchEvent(new CustomEvent("justus:shared")));
    await expect.poll(() => frames.some((f) => f.includes(id)), { timeout: 10_000 }).toBe(true);

    const frame = frames.find((f) => f.includes(id)) ?? "";
    const batches: { id: string; photos: { name: string; type: string; url: string }[] }[] =
      JSON.parse(frame.slice(frame.indexOf("{"))).result?.batches ?? [];
    const photos = batches.find((b) => b.id === id)?.photos ?? [];
    expect(photos.map((p) => p.name)).toEqual(["share-a.jpg", "share-b.png"]);
    expect(photos.map((p) => p.type)).toEqual(["image/jpeg", "image/png"]);

    const want = [
      sha(readFileSync(fixture("share-a.jpg"))),
      sha(readFileSync(fixture("share-b.png"))),
    ];
    for (const [i, p] of photos.entries()) {
      const got = await fetchedIn(page, { url: p.url });
      expect(got).toEqual({ status: 200, type: p.type, sha: want[i] });
    }
  } finally {
    rmSync(resolve(CACHE, "shared-in", id), { recursive: true, force: true });
  }
});

interface FetchedInOptions {
  url: string;
}

/** What the page itself gets from an address. */
function fetchedIn(page: Page, options: FetchedInOptions) {
  return page.evaluate(async (url) => {
    const r = await fetch(url);
    const bytes = new Uint8Array(await r.arrayBuffer());
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return {
      status: r.status,
      type: r.headers.get("content-type"),
      sha: [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join(""),
    };
  }, options.url);
}

/** Two per-run PNGs on disk, shared as a batch. */
function shareTwo(salt: number, names: [string, string]) {
  const dir = mkdtempSync(join(tmpdir(), "share-in-"));
  const files = names.map((name, i) => {
    const path = join(dir, name);
    writeFileSync(path, pngOf(...runColour(salt + i)));
    return { path, name };
  });
  const { id } = writeSharedBatch(CACHE, files);
  const batchDir = resolve(CACHE, "shared-in", id);
  return {
    batchDir,
    hashes: files.map(({ path }) => sha(readFileSync(path))),
    cleanup: () => (
      rmSync(dir, { recursive: true, force: true }),
      rmSync(batchDir, { recursive: true, force: true })
    ),
  };
}

test("photos shared from another app go into the album tapped on the sheet", async ({ page }) => {
  const album = await openAlbum(page);
  const albumUrl = page.url();
  const before = await page.locator("figure img").count();
  await page.goto("/");
  const shared = shareTwo(21, ["share-c.png", "share-d.png"]);
  try {
    await page.evaluate(() => dispatchEvent(new CustomEvent("justus:shared")));
    const sheet = page.getByRole("dialog", {
      name: copyText("share_to_album.add_photos_to", { count: 2 }),
    });
    await expect(sheet).toBeVisible();
    await sheet
      .getByRole("button", {
        name: copyText("share_to_album.add_photos_to_album", { count: 2, name: album }),
      })
      .click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(albumUrl);
    await expect(page.locator("figure img")).toHaveCount(before + 2, { timeout: 20_000 });
    await expect(
      page.getByRole("button", { name: copyText("gallery.view", { name: "share-c.png" }) }),
    ).toBeVisible();
    await expect.poll(() => existsSync(shared.batchDir), { timeout: 10_000 }).toBe(false);
  } finally {
    shared.cleanup();
  }
});

test("photos shared from another app go into an album of originals after its question, byte for byte", async ({
  page,
}) => {
  const name = "Shared originals";
  await startAlbum(page, { name });
  const shared = shareTwo(41, ["share-i.png", "share-j.png"]);
  try {
    await page.evaluate(() => dispatchEvent(new CustomEvent("justus:shared")));
    const sheet = page.getByRole("dialog", {
      name: copyText("share_to_album.add_photos_to", { count: 2 }),
    });
    await sheet
      .getByRole("button", {
        name: copyText("share_to_album.add_photos_to_album", { count: 2, name }),
      })
      .click();
    const question = page.getByText(copyText("originals.add_title", { album: name }));
    await expect(question).toBeVisible();
    await page
      .getByRole("button", { name: copyText("originals.add_confirm"), exact: true })
      .click();
    await expect(sheet).toBeHidden();
    const tile = page.getByRole("button", {
      name: copyText("gallery.view", { name: "share-i.png" }),
    });
    await tile.click({ timeout: 20_000 });
    const url = await page.locator("img[data-open-photo]").getAttribute("src");
    const got = await fetchedIn(page, { url: url ?? "" });
    expect(got).toEqual({ status: 200, type: "image/png", sha: shared.hashes[0] });
    await expect.poll(() => existsSync(shared.batchDir), { timeout: 10_000 }).toBe(false);
  } finally {
    shared.cleanup();
  }
});

test("Not now removes the shared photos from the inbox and adds nothing", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("figure img").first()).toBeAttached({ timeout: 20_000 });
  const shared = shareTwo(23, ["share-e.png", "share-f.png"]);
  try {
    await page.evaluate(() => dispatchEvent(new CustomEvent("justus:shared")));
    const sheet = page.getByRole("dialog", {
      name: copyText("share_to_album.add_photos_to", { count: 2 }),
    });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: copyText("invite.not_now") }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(() => existsSync(shared.batchDir), { timeout: 10_000 }).toBe(false);
  } finally {
    shared.cleanup();
  }
});

test.describe("a phone start, which passes through the welcome", () => {
  // The Android shell changes the page origin each launch, so the seen flag is gone and the
  // start goes through /welcome until the albums arrive (welcome.ts leavesWelcomeForSavedProfile).
  test.use({ storageState: { cookies: [], origins: [] } });
  // A fresh phone agrees to the terms once; this test is about the welcome that follows.
  test.beforeEach(({ page }) =>
    page.addInitScript(() => localStorage.setItem("justus:terms-accepted", "1")),
  );

  test("the sheet opens once the welcome has gone", async ({ page }) => {
    const shared = shareTwo(25, ["share-g.png", "share-h.png"]);
    try {
      await page.goto("/");
      await expect(page).not.toHaveURL(/\/welcome$/, { timeout: 20_000 });
      const sheet = page.getByRole("dialog", {
        name: copyText("share_to_album.add_photos_to", { count: 2 }),
      });
      await expect(sheet).toBeVisible();
      await sheet.getByRole("button", { name: copyText("invite.not_now") }).click();
      await expect.poll(() => existsSync(shared.batchDir), { timeout: 10_000 }).toBe(false);
    } finally {
      shared.cleanup();
    }
  });
});
