import { type CDPSession, expect, type Page, test } from "@playwright/test";
import { copyText } from "./copy.js";

interface Move {
  across?: number;
  down?: number;
  fingers?: number;
}

/** A finger on the screen, moved through the browser's own input, so the page scrolls or pulls as on a phone. */
class Finger {
  readonly #cdp: CDPSession;
  readonly #from = { x: 200, y: 150 };

  constructor(cdp: CDPSession) {
    this.#cdp = cdp;
  }

  static async on(page: Page) {
    return new Finger(await page.context().newCDPSession(page));
  }

  #points(move: Move) {
    const { across = 0, down = 0, fingers = 1 } = move;
    return Array.from({ length: fingers }, (_, id) => ({
      x: this.#from.x + across + id * 60,
      y: this.#from.y + down,
      id,
    }));
  }

  async drag(move: Move) {
    await this.#cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: this.#points({ fingers: move.fingers }),
    });
    for (let part = 1; part <= 10; part += 1) {
      await this.#cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: this.#points({
          across: ((move.across ?? 0) * part) / 10,
          down: ((move.down ?? 0) * part) / 10,
          fingers: move.fingers,
        }),
      });
    }
  }

  async letGo() {
    await this.#cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
}

/** Every page with a Refresh button; "album" is the first album on /albums. */
const REFRESH_PAGES = ["/", "/mine", "/albums", "album", "/sharing"];

/** The Refresh button on the page, by its name. */
function refreshButton(page: Page) {
  return page.getByRole("button", { name: copyText("gallery.refresh"), exact: true });
}

interface PathOfOptions {
  path: string;
}

/** The path to open for `path`; "album" becomes the first album's link on /albums. */
async function pathOf(page: Page, options: PathOfOptions): Promise<string> {
  const { path } = options;
  if (path !== "album") return path;
  await page.goto("/albums");
  const link = page.locator("a[href^='/albums/']").first();
  await expect(link).toBeVisible({ timeout: 20_000 });
  const href = await link.getAttribute("href");
  if (href === null) throw new Error("no album link on /albums");
  return href;
}

/** Past the point that refreshes on a phone 844 px high, and well short of it. */
const FAR = 220;
const SHORT = 60;

/** The names of what the page asks the app for, from now on. */
function askedFor(page: Page) {
  const names: string[] = [];
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const text = typeof payload === "string" ? payload : payload.toString("latin1");
      const name = /"event":"([^"]+)"/.exec(text)?.[1];
      if (name !== undefined) names.push(name);
    });
  });
  return names;
}

const EVERYTHING = ["photos.folders", "photos.list", "photos.requests", "photos.status"];

/** Opens `path` and waits until the page has stopped reading, so a later request is the refresh's own. */
async function openQuiet(page: Page, options: { path: string; names: string[] }) {
  const { path, names } = options;
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => names).toEqual(expect.arrayContaining(EVERYTHING));
  let last = -1;
  await expect
    .poll(
      () => {
        const still = names.length === last;
        last = names.length;
        return still;
      },
      { intervals: [500] },
    )
    .toBe(true);
  names.length = 0;
}

test.describe("pull to refresh", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
  test.skip(({ browserName }) => browserName !== "chromium", "a real finger needs CDP");

  for (const path of ["/", "/albums", "/sharing"]) {
    test(`pulling ${path} down reads photos, status, albums and requests again, and says so`, async ({
      page,
    }) => {
      const names = askedFor(page);
      await openQuiet(page, { path, names });
      const heading = page.getByRole("heading", { level: 1 });
      const home = (await heading.boundingBox())?.y ?? 0;
      const finger = await Finger.on(page);
      await finger.drag({ down: FAR });
      const pulled = (await heading.boundingBox())?.y ?? 0;
      expect(pulled - home).toBeGreaterThan(64);
      expect(pulled - home).toBeLessThan(FAR);
      expect(names).toEqual([]);

      await finger.letGo();
      const pulledPage = page.locator("[data-pull-page]");
      await expect(pulledPage).toHaveAttribute("data-pull", "holding");
      await expect.poll(() => names).toEqual(expect.arrayContaining(EVERYTHING));
      await expect(pulledPage).not.toHaveAttribute("data-pull");
      await expect(page.getByText(copyText("refresh.refreshed"), { exact: true })).toBeAttached();
      await expect.poll(async () => (await heading.boundingBox())?.y).toBe(home);
    });
  }

  test("a short pull goes back and reads nothing", async ({ page }) => {
    const names = askedFor(page);
    await openQuiet(page, { path: "/", names });
    const finger = await Finger.on(page);
    await finger.drag({ down: SHORT });
    await expect(page.locator("[data-pull-page]")).toHaveAttribute("data-pull", "pulling");
    await finger.letGo();
    await expect(page.locator("[data-pull-page]")).not.toHaveAttribute("data-pull");
    expect(names).toEqual([]);
  });

  test("sideways, two fingers and a page scrolled down are no pull, and the page still scrolls", async ({
    page,
  }) => {
    const names = askedFor(page);
    await openQuiet(page, { path: "/", names });
    await page.addStyleTag({ content: "body { min-height: 3000px; }" });
    const pulledPage = page.locator("[data-pull-page]");
    const finger = await Finger.on(page);
    for (const move of [
      { across: 150, down: 40 },
      { down: FAR, fingers: 2 },
    ]) {
      await finger.drag(move);
      await expect(pulledPage).not.toHaveAttribute("data-pull");
      await finger.letGo();
    }
    await finger.drag({ down: -140 });
    await finger.letGo();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(50);
    await finger.drag({ down: FAR });
    await expect(pulledPage).not.toHaveAttribute("data-pull");
    await finger.letGo();
    expect(names).toEqual([]);
  });

  test("an open photo and an open sheet do not pull the page behind them", async ({ page }) => {
    const names = askedFor(page);
    await openQuiet(page, { path: "/albums", names });
    const pulledPage = page.locator("[data-pull-page]");
    const finger = await Finger.on(page);
    await page.getByRole("button", { name: copyText("gallery.new_album") }).click();
    await expect(page.locator("dialog[open]")).toBeVisible();
    await finger.drag({ down: FAR });
    await expect(pulledPage).not.toHaveAttribute("data-pull");
    await finger.letGo();
    await page.keyboard.press("Escape");

    await page.goto("/");
    await page.locator("figure").first().click();
    await expect(page.getByRole("button", { name: copyText("lightbox.more_options") })).toBeVisible(
      {
        timeout: 20_000,
      },
    );
    await finger.drag({ down: FAR });
    await expect(pulledPage).not.toHaveAttribute("data-pull");
    await finger.letGo();
  });

  for (const path of REFRESH_PAGES) {
    test(`on a phone, ${path} has one Refresh button, out of sight until a keyboard reaches it`, async ({
      page,
    }) => {
      await page.goto(await pathOf(page, { path }));
      const button = refreshButton(page);
      await expect(button).toHaveCount(1, { timeout: 20_000 });
      expect((await button.boundingBox())?.width).toBeLessThanOrEqual(1);
      await expect(async () => {
        await page.keyboard.press("Tab");
        await expect(button).toBeFocused({ timeout: 50 });
      }).toPass({ intervals: [0] });
      expect((await button.boundingBox())?.width).toBeGreaterThanOrEqual(44);
    });
  }
});

test("with a mouse, the Refresh button reads everything again", async ({ page }) => {
  const names = askedFor(page);
  await openQuiet(page, { path: "/", names });
  const button = page.getByRole("button", { name: copyText("gallery.refresh"), exact: true });
  await expect(button).toBeVisible();
  await button.click();
  await expect(button).toHaveAttribute("aria-busy", "true");
  await expect.poll(() => names).toEqual(expect.arrayContaining(EVERYTHING));
  await expect(button).not.toHaveAttribute("aria-busy");
  await expect(page.locator("[data-pull-page]")).not.toHaveAttribute("data-pull");
});

for (const path of REFRESH_PAGES) {
  test(`with a mouse, ${path} has one visible Refresh button`, async ({ page }) => {
    await page.goto(await pathOf(page, { path }));
    const button = refreshButton(page);
    await expect(button).toHaveCount(1, { timeout: 20_000 });
    expect((await button.boundingBox())?.width).toBeGreaterThanOrEqual(44);
  });
}
