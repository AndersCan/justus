/**
 * Two real bare instances: Ben's phone is paused with his album open while Ada adds 100 photos;
 * from the moment it is back his album never reads as empty, and it ends with all 101 photos
 * in the order she picked, three times over.
 *
 *   pnpm test:e2e-p2p -g "while Ben's phone sleeps"
 */
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import {
  askToJoin,
  copyInviteLink,
  createAlbum,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

declare global {
  interface Window {
    badSample?: string;
    sampling?: ReturnType<typeof setInterval>;
  }
}

const ALBUM = "Asleep batch trip";
const FIRST = "asleep-first.png";
const PICKED = Array.from({ length: 100 }, (_, i) => {
  const number = String(i + 1).padStart(3, "0");
  return `asleep-${number}.png`;
});

test.afterEach(() => resumeAll());

test("the 100 photos Ada adds while Ben's phone sleeps all show on waking, and his album never reads as empty", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(300_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: FIRST, colour: 101 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: FIRST }) }),
  ).toBeVisible({ timeout: 60_000 });

  const toastText = words("add_photos.added_photos_to", { added: 100, album: ALBUM });
  let shown = [FIRST];
  for (const round of [1, 2, 3]) {
    // Three rounds: with one, Ben's list can land after the photo list and fill the album anyway.
    // 5 s, then 2 s paused, as in the run that found this: Ben is idle before Ada adds.
    await b.waitForTimeout(5_000);
    const resume = await pausePhone(instances[1]);
    await a.waitForTimeout(2_000);
    const picked = PICKED.map((name) => name.replace("asleep", `asleep-${round}`));
    await a.setInputFiles(
      "input[type=file]",
      picked.map((name, i) => ({
        name,
        mimeType: "image/png",
        buffer: pngOf(...runColour(102 + round * 100 + i)),
      })),
    );
    // 120 s: 100 adds took 8 s on a desktop; a loaded runner is many times slower.
    await expect(
      a.locator("[data-toast-host]").getByText(toastText),
      "Ada's end toast",
    ).toBeVisible({ timeout: 120_000 });

    // Sampled inside Ben's page, from before the resume, so a short empty spell is not missed.
    await b.evaluate((emptyText) => {
      function sample() {
        const empty = [...document.querySelectorAll("h2")].some(
          (h) => h.textContent.trim() === emptyText,
        );
        if (empty) {
          window.badSample ??= `Ben's album reads "${emptyText}"`;
        } else if (!document.querySelector("[data-photo-tile]")) {
          window.badSample ??= "Ben's album has no photo tile";
        }
      }
      sample();
      window.sampling ??= setInterval(sample, 100);
    }, words("gallery.no_photos_in_this_album"));
    resume();

    shown = [...picked, ...shown];
    const expected = shown.map((name) => copyText("gallery.view", { name: name }));
    await expect
      .poll(
        async () => {
          const { bad, tiles } = await b.evaluate(() => ({
            bad: window.badSample,
            tiles: [...document.querySelectorAll("[data-photo-tile]")].map((e) =>
              e.getAttribute("aria-label"),
            ),
          }));
          // A bad sample stays, so the poll cannot pass after one, and its failure quotes it.
          return bad ?? tiles;
        },
        { message: "Ben's photos after his phone woke", timeout: 60_000 },
      )
      .toEqual(expected);

    // Toasts fade after ~3 s; the next round's end toast must not be a left-over of this one.
    await expect(
      a.locator("[data-toast-host]").getByText(toastText),
      "Ada's toast gone",
    ).toBeHidden({
      timeout: 30_000,
    });
  }
});
