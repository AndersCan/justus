/**
 * Ben downloads all of Ada's album: his card counts the photos as they come, then says that all are saved.
 * Ada's page never shows a card.
 */
import { openAlbum } from "../album-pages.ts";
import { askToJoin, copyInviteLink, createAlbum, resumeAll, setName, skipIntro } from "./steps.ts";
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import { noisePng } from "../add-photos.ts";
import { copyText } from "../copy.ts";

const ALBUM = "Speed trip";
/** Noise photos of this side stay several MB each, so they take a moment to come. */
const SIDE = 1600;
const FILES = ["speed-1.png", "speed-2.png", "speed-3.png", "speed-4.png"];
const LATER_FILES = FILES.slice(1);

test.afterEach(() => resumeAll());

test("Ben's card counts the photos as they come, then says all are saved, and Ada never sees one", async ({
  instancePages,
}) => {
  test.setTimeout(600_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: FILES[0], colour: 61, picture: noisePng(SIDE, SIDE) });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await openAlbum(a);
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await b.getByRole("button", { name: copyText("album.more_options") }).click();
  await b.getByRole("menuitemcheckbox", { name: copyText("keep_all.title") }).click();
  await b.keyboard.press("Escape");

  // Notes each kind of card a page showed: on this machine photos can come faster than a check looks.
  for (const page of [a, b]) {
    await page.evaluate(() => {
      const { dataset } = document.body;
      const note = () => {
        const kind =
          document.querySelector<HTMLElement>("[data-download-card]")?.dataset.downloadCard;
        const seen = dataset.cardsSeen?.split(" ") ?? [];
        if (kind !== undefined && !seen.includes(kind))
          dataset.cardsSeen = [...seen, kind].join(" ");
      };
      new MutationObserver(note).observe(document.body, { subtree: true, childList: true });
    });
  }
  const cardsSeen = (page: Page) => page.evaluate(() => document.body.dataset.cardsSeen);

  const laterPictures = LATER_FILES.map((name) => ({
    name,
    mimeType: "image/png",
    buffer: noisePng(SIDE, SIDE),
  }));
  await a.setInputFiles("input[type=file]", laterPictures);

  const card = b.locator("[data-download-card]");
  const all = copyText("gallery.saved_count", { here: FILES.length, total: FILES.length });
  await expect(card, "Ben's card says that all came").toContainText(all, { timeout: 180_000 });
  await expect(card, "a finished album shows no speed").not.toContainText("MB/s");

  expect(await cardsSeen(b), "Ben's card counted the photos").toContain("photos");
  expect(await cardsSeen(a), "Ada's page never shows a card").toBeUndefined();
  const viewButtons = FILES.map((name) =>
    b.getByRole("button", { name: copyText("gallery.view", { name }) }),
  );
  await Promise.all(viewButtons.map((button) => expect(button).toBeVisible({ timeout: 30_000 })));
});
