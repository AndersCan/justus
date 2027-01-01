import { type Page, expect } from "@playwright/test";
import { copyText } from "./copy.js";

/** The middle of a 390 by 844 screen. */
export const MIDDLE = { x: 195, y: 420 };

interface Pinch {
  from: number;
  to: number;
}

/** Puts two fingers down around the middle of the screen, `from` px apart. */
export async function touchDown(page: Page, from: number) {
  const cdp = await page.context().newCDPSession(page);
  let apart = from;
  function fingers() {
    return [-0.5, 0.5].map((side, id) => ({ x: MIDDLE.x + side * apart, y: MIDDLE.y, id }));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers() });
  return {
    async moveTo(to: number) {
      const start = apart;
      for (let part = 1; part <= 10; part += 1) {
        apart = start + ((to - start) * part) / 10;
        await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers() });
      }
    },
    async up() {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    },
  };
}

/** Two fingers around the middle of the screen, `from` px apart, moved until they are `to` px apart. */
export async function pinch(page: Page, { from, to }: Pinch) {
  const fingers = await touchDown(page, from);
  await fingers.moveTo(to);
  await fingers.up();
}

export async function ctrlScroll(page: Page, down: number) {
  await page.mouse.move(MIDDLE.x, MIDDLE.y);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, down);
  await page.keyboard.up("Control");
}

/** The Photos page with every photo. */
export async function openPhotos(page: Page) {
  await page.goto("/");
  const nav = page.getByRole("navigation", { name: copyText("app.main") }).last();
  await nav.getByRole("link", { name: copyText("app.photos") }).click();
  const views = page.getByRole("navigation", { name: copyText("gallery.show_photos") });
  await views.getByRole("link", { name: copyText("gallery.all"), exact: true }).click();
  await expect(page.locator("[data-photo-tile]").first()).toBeVisible({ timeout: 20_000 });
}
