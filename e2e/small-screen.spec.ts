import { openAlbum, openPeople, pickViewerItem, startAlbum } from "./album-pages.ts";
import { expect, type Locator, test } from "@playwright/test";
import { copyText } from "./copy.ts";
import { actAsPhoneApp } from "./phone-app.ts";

/** The narrowest phone, and an album name that does not fit on one line. */
const NAME = "Summer by the lake";

test.use({ viewport: { width: 320, height: 640 } });

/** Whether some of the element's own text is cut off. */
function isCut(element: Locator): Promise<boolean> {
  return element.evaluate((node) => {
    const text = node.shadowRoot?.querySelector("[part~=label]") ?? node;
    return text.scrollWidth > text.clientWidth || text.scrollHeight > text.clientHeight;
  });
}

test("at 320 px the heading names the album in full, the add button fits, and the card shows the whole count", async ({
  page,
}) => {
  await startAlbum(page, { name: NAME });
  await openPeople(page);
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText(copyText("album.people_title"));
  expect(await isCut(heading)).toBe(false);
  await openAlbum(page);
  expect(await isCut(page.getByRole("heading", { name: NAME }))).toBe(false);
  const add = page.locator("[data-add-photos]");
  await expect(add).toContainText(copyText("gallery.add_photos_or_videos"));
  expect(await isCut(add)).toBe(false);

  await page.goto("/albums");
  const countLine = page.locator("[data-album-card]", { hasText: NAME }).locator("p").last();
  // The longest line a card shows, whatever this album holds now.
  await countLine.evaluate((line) => line.prepend("120 photos, 34 videos, "));
  expect(await isCut(countLine)).toBe(false);
});

test("a short album name shares its row with People, a long one has the full width above it, and an extreme one stops at three lines", async ({
  page,
}) => {
  const people = page.locator("[data-people-link]");
  async function header(name: string) {
    await startAlbum(page, { name });
    const title = page.getByRole("heading", { name });
    await expect(people).toBeVisible();
    const box = (await title.boundingBox())!;
    return {
      title,
      height: box.height,
      bottom: box.y + box.height,
      link: await people.boundingBox(),
    };
  }
  const short = await header("Lake");
  expect(short.link!.y).toBeLessThan(short.bottom);

  const long = await header("Grandma's seventieth birthday at the lake");
  expect(await isCut(long.title)).toBe(false);
  expect(long.height).toBeGreaterThan(short.height);
  expect(long.link!.y).toBeGreaterThanOrEqual(long.bottom);

  const extreme = await header("W".repeat(60));
  expect(extreme.height).toBeCloseTo(3 * short.height, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

for (const width of [320, 390]) {
  test(`at ${width} px with text twice as large, the album menu opens, stays on the screen and scrolls`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 568 });
    await startAlbum(page, { name: NAME });
    await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
    await page.getByRole("button", { name: copyText("album.more_options") }).click();
    const last = page.getByRole("menuitem").last();
    await last.scrollIntoViewIfNeeded();
    for (const item of await page.getByRole("menuitem").all()) {
      const box = await item.boundingBox();
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      expect(await isCut(item)).toBe(false);
      const spill = await item.evaluate((each) => each.scrollHeight - each.clientHeight);
      expect(spill, "words that run into the next line of the menu").toBeLessThanOrEqual(1);
    }
    await expect(last).toBeInViewport({ ratio: 0.9 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test("with text twice as large, what a new album holds fits the sheet, and an arrow key picks the other kind", async ({
  page,
}) => {
  await page.goto("/albums");
  await page.addStyleTag({ content: "html { font-size: 200% !important; }" });
  await page.getByRole("button", { name: copyText("gallery.new_album"), exact: true }).click();
  const sheet = page.getByRole("dialog", { name: copyText("gallery.new_album") });
  const kinds = sheet.getByRole("radiogroup", { name: copyText("originals.what_it_holds") });
  const spill = await kinds.evaluate((each) => each.scrollWidth - each.clientWidth);
  expect(spill).toBeLessThanOrEqual(0);
  const originals = kinds.getByRole("radio", { name: copyText("originals.originals") });
  await expect(originals).toBeChecked();
  await originals.press("ArrowRight");
  const copies = kinds.getByRole("radio", { name: copyText("originals.copies") });
  await expect(copies).toBeChecked();
  await expect(copies).toHaveAccessibleDescription(copyText("originals.copies_about"));
});

/** Friends this one phone cannot have by itself. */
const FRIENDS = [
  { identity: "a".repeat(64), name: "Ben" },
  { identity: "b".repeat(64), name: "Aunt Margaret" },
];

/** The two ways a phone makes text larger: the spaces around it, or the letters alone. */
const TWICE_AS_LARGE = [
  { css: "html { font-size: 200% !important; }", letters: 1 },
  { css: "html { -webkit-text-size-adjust: 200% !important; }", letters: 2 },
];

/** Two friends with one name, told apart by their words alone. */
const SAME_NAME_FRIENDS = [
  { identity: "c".repeat(64), name: "Ben" },
  { identity: "d".repeat(64), name: "Ben" },
];

/** The words each of them has; the longer one is about 50 letters. */
const WORDS_BY_IDENTITY: Record<string, string> = {
  ["c".repeat(64)]: "apple river candle mountain pencil orbit",
  ["d".repeat(64)]: "violet tiger lemon harbour pepper anchor mirror",
};

/** The words of the identity the backend is asked about, found in the request's text. */
function wordsAsked(request: unknown): string {
  const text = JSON.stringify(request);
  return Object.entries(WORDS_BY_IDENTITY).find(([identity]) => text.includes(identity))?.[1] ?? "";
}

/** How high the letters of the element are drawn. */
function lettersHeight(element: Locator): Promise<number> {
  return element.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getClientRects()[0].height;
  });
}

/** The words of the element's text that go over more than one line. */
function brokenWords(element: Locator): Promise<string[]> {
  return element.evaluate((node) => {
    const text = [...node.childNodes].find((child) => child.textContent && child instanceof Text);
    const words = [...(text?.textContent ?? "").matchAll(/\S+/g)];
    const broken = words.filter((word) => {
      const range = document.createRange();
      range.setStart(text!, word.index);
      range.setEnd(text!, word.index + word[0].length);
      return new Set([...range.getClientRects()].map((line) => line.top)).size > 1;
    });
    return broken.map(([word]) => word);
  });
}

test.describe("in a phone's browser", () => {
  // Only a phone's browser makes the letters alone larger.
  test.use({ isMobile: true, hasTouch: true });

  for (const width of [320, 390]) {
    test(`at ${width} px with text twice as large, friends' names break between words and every tab shows`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 640 });
      await actAsPhoneApp(page, { "friends.list": () => ({ friends: FRIENDS }) });
      await startAlbum(page, { name: NAME });
      for (const { css, letters } of TWICE_AS_LARGE) {
        await page.goto("/peers");
        await page.addStyleTag({ content: css });
        for (const { name } of FRIENDS) {
          const shown = page.getByRole("listitem").getByText(name, { exact: true });
          await expect(shown).toBeVisible();
          expect(await brokenWords(shown), css).toEqual([]);
        }
        await page.goto("/albums");
        const tabs = page.locator("a.ui-tab, a.ui-tab-selected");
        // The tabs come with the album list.
        await expect(tabs).toHaveCount(3, { timeout: 20_000 });
        const before = await lettersHeight(tabs.first());
        await page.addStyleTag({ content: css });
        const grown = (await lettersHeight(tabs.first())) / before;
        expect(grown, `letters after ${css}`).toBeCloseTo(letters, 0);
        for (const tab of await tabs.all()) await expect(tab).toBeInViewport({ ratio: 1 });
        const track = page.locator("nav", { has: tabs.first() }).first();
        expect(await isCut(track), css).toBe(false);
      }
    });
  }

  test("at 320 by 568 px with text twice as large, two friends named Ben are asked about by their own words, and both buttons show", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await actAsPhoneApp(page, {
      "friends.list": () => ({ friends: SAME_NAME_FRIENDS }),
      "friends.words": (args) => ({
        words: { theirs: wordsAsked(args), yours: "own words" },
      }),
    });
    await startAlbum(page, { name: NAME });
    for (const { css } of TWICE_AS_LARGE) {
      await page.goto("/peers");
      await page.addStyleTag({ content: css });
      const rows = page.getByRole("listitem").filter({ hasText: "Ben" });
      for (const [index, friend] of SAME_NAME_FRIENDS.entries()) {
        const other = SAME_NAME_FRIENDS[1 - index];
        await rows.nth(index).getByRole("button").first().click();
        await page
          .getByRole("button", { name: copyText("settings_friends.remove_label", { name: "Ben" }) })
          .click();
        const title = copyText("settings_friends.confirm_title", { name: "Ben" });
        await expect(page.getByText(title), css).toBeVisible();
        await expect(page.getByText(WORDS_BY_IDENTITY[friend.identity]), css).toBeVisible({
          timeout: 20_000,
        });
        await expect(page.getByText(WORDS_BY_IDENTITY[other.identity]), css).toHaveCount(0);
        const remove = page.getByRole("button", {
          name: copyText("settings_friends.remove"),
          exact: true,
        });
        const keep = page.getByRole("button", { name: copyText("confirm.keep"), exact: true });
        await expect(remove, css).toBeInViewport({ ratio: 1 });
        await expect(keep, css).toBeInViewport({ ratio: 1 });
        await keep.click();
        await expect(page.getByText(title)).toHaveCount(0);
        await page.goto("/peers");
        await page.addStyleTag({ content: css });
      }
    }
  });
});

test("Undo after a delete is 44 px high, and from the keyboard it leaves focus on the photo", async ({
  page,
}) => {
  await page.goto("/albums");
  await page
    .locator("[data-album-card]")
    .filter({ has: page.locator("img") })
    .first()
    .click();
  const tile = page.locator("[data-photo-tile]").first();
  const key = await tile.getAttribute("data-photo-tile");
  await tile.click();
  await pickViewerItem(page, { id: "lightbox.delete_2" });
  await page
    .locator("wa-dialog[open]")
    .getByRole("button", { name: copyText("lightbox.delete_2") })
    .click();
  const undo = page.getByRole("button", { name: copyText("albums.undo") });
  // The toast grows a little as it comes in, so this is its height without that motion.
  const height = await undo.evaluate((button: HTMLElement) => button.offsetHeight);
  expect(height).toBeGreaterThanOrEqual(44);
  await undo.press("Enter");
  // The deleted photo can still fade out as an inert picture beside the one that came back.
  await expect(page.locator(`[data-photo-tile="${key}"]:not([inert])`)).toBeFocused();
});

test("links, tabs and lines that unfold are 44 px high", async ({ page }) => {
  async function heights(selector: string) {
    const all = page.locator(selector).filter({ visible: true });
    await expect(all.first()).toBeVisible();
    return all.evaluateAll((found) => found.map((each) => each.getBoundingClientRect().height));
  }
  await startAlbum(page, { name: NAME });
  await expect(page.locator("[data-album-menu]")).toBeVisible();
  const inHeader = await heights("[data-back-link], [data-people-link], [data-album-menu]");
  expect(inHeader).toHaveLength(3);
  expect(Math.min(...inHeader)).toBeGreaterThanOrEqual(44);
  await page.goto("/albums");
  expect(Math.min(...(await heights("a.ui-tab, a.ui-tab-selected")))).toBeGreaterThanOrEqual(44);
  await page.goto("/settings/storage");
  const inStorage = await heights("main a");
  expect(Math.min(...inStorage)).toBeGreaterThanOrEqual(44);
  await page.goto("/help");
  expect(Math.min(...(await heights("main a, main summary")))).toBeGreaterThanOrEqual(44);
});
