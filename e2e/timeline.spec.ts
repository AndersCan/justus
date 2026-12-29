import { expect, test } from "@playwright/test";
import { pickViewerItem } from "./album-pages.ts";
import { openAlbum, pickPhotos } from "./add-photos.js";
import { copyText } from "./copy.js";

/** A 1x1 baseline (Huffman) JPEG, as Chromium encodes it. The upload path now
 * decodes and re-encodes photos, so the fixture must be one a browser can open
 * (an arithmetic-coded JPEG, SOF9, is not). */
const BASE_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAABQj/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCFALDHv//Z",
  "base64",
);

/** A JPEG whose EXIF says it was taken on 1998-07-04: an Exif APP1 segment
 * (TIFF → Exif IFD → DateTimeOriginal) spliced in right after SOI. */
function jpegTakenIn1998(): Buffer {
  const date = Buffer.from("1998:07:04 12:00:00\0", "latin1");
  const tiff = Buffer.alloc(8 + 18 + 18 + date.length);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8); // IFD0: one entry, the Exif IFD pointer
  tiff.writeUInt16LE(0x8769, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26); // Exif IFD: DateTimeOriginal
  tiff.writeUInt16LE(0x9003, 28);
  tiff.writeUInt16LE(2, 30);
  tiff.writeUInt32LE(date.length, 32);
  tiff.writeUInt32LE(44, 36);
  date.copy(tiff, 44);
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const app1 = Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]);
  return Buffer.concat([BASE_JPEG.subarray(0, 2), app1, body, BASE_JPEG.subarray(2)]);
}

test("photos sort by date added or by the date taken in their EXIF", async ({ page }) => {
  await openAlbum(page);
  const before = await page.locator("figure img").count();

  await pickPhotos(page, {
    name: "fireworks-1998.jpg",
    mimeType: "image/jpeg",
    buffer: jpegTakenIn1998(),
  });
  await expect(page.locator("figure img")).toHaveCount(before + 1, { timeout: 20_000 });
  const tile = page.getByRole("button", {
    name: copyText("gallery.view", { name: "fireworks-1998.jpg" }),
  });

  // Date added: it was just added, so it leads under copyText("photo_scope.recently_added").
  async function sortBy(id: "gallery.date_added" | "gallery.date_taken") {
    await page.getByRole("button", { name: copyText("album.more_options") }).click();
    const name = `${copyText("gallery.sort_by")} ${copyText(id)}`;
    await page.getByRole("menuitemcheckbox", { name }).click();
  }
  await sortBy("gallery.date_added");
  await expect(page.getByRole("heading", { name: /^Recently added/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /^July 1998/ })).toHaveCount(0);

  // Date taken: it moves to where it belongs on the real timeline — last.
  await sortBy("gallery.date_taken");
  await expect(page.getByRole("heading", { name: /^July 1998/ })).toBeVisible();
  await expect(page.locator("figure").last()).toHaveAttribute(
    "aria-label",
    copyText("gallery.view", { name: "fireworks-1998.jpg" }),
  );
  await expect
    .poll(() => tile.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

  await tile.click();
  await pickViewerItem(page, { id: "lightbox.details" });
  const details = page.getByRole("dialog", { name: copyText("lightbox.details") });
  await expect(
    details.getByText(copyText("lightbox.taken", { date: "July 4, 1998" }), { exact: true }),
  ).toBeVisible();
  await details.getByRole("button", { name: copyText("photo_holders.close") }).click();
  await expect(details).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Put the default back for later specs.
  await sortBy("gallery.date_added");
});
