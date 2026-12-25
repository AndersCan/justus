/** An encrypted album: B joins and reads the photo, A's keyring holds only ciphertext, and removing B drops her keyring entry, and she gets nothing new. */
import type { Page } from "@playwright/test";
import { askToRemove } from "../person-sheet.js";
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { pngOf, runColour } from "../add-photos.js";
import { askToJoin, copyInviteLink, createAlbum, skipIntro } from "./steps.ts";

const ALBUM = "Sealed trip";
const PHOTO = "sealed-first.png";
const LATER = "sealed-later.png";

interface KeyringEntry {
  path: string;
  bytes: number;
  readsAsPlainKeys: boolean;
}

interface KeyringAlbum {
  album: string;
  drive: string;
  entries: KeyringEntry[];
  listError?: string;
}

interface KeyringSnapshot {
  albums: KeyringAlbum[];
}

function isKeyringEntry(value: unknown): value is KeyringEntry {
  return (
    typeof value === "object" &&
    value !== null &&
    "path" in value &&
    typeof value.path === "string" &&
    "bytes" in value &&
    typeof value.bytes === "number" &&
    "readsAsPlainKeys" in value &&
    typeof value.readsAsPlainKeys === "boolean"
  );
}

function isKeyringAlbum(value: unknown): value is KeyringAlbum {
  return (
    typeof value === "object" &&
    value !== null &&
    "album" in value &&
    typeof value.album === "string" &&
    "drive" in value &&
    typeof value.drive === "string" &&
    "entries" in value &&
    Array.isArray(value.entries) &&
    value.entries.every(isKeyringEntry)
  );
}

function isKeyringSnapshot(value: unknown): value is KeyringSnapshot {
  return (
    typeof value === "object" &&
    value !== null &&
    "albums" in value &&
    Array.isArray(value.albums) &&
    value.albums.every(isKeyringAlbum)
  );
}

interface KeyringOfOptions {
  albumId: string;
}

/** The Admin's keyring listing for one album, from its loopback `/__keyring` route. */
async function keyringOf(
  admin: Page,
  options: KeyringOfOptions,
): Promise<KeyringAlbum | undefined> {
  const response = await admin.context().request.get("/__keyring");
  expect(response.status()).toBe(200);
  const body: unknown = await response.json();
  if (!isKeyringSnapshot(body)) throw new Error("/__keyring has an unexpected shape");
  return body.albums.find((album) => album.album === options.albumId);
}

function albumIdOf(page: Page): string {
  const segment = new URL(page.url()).pathname.split("/")[2];
  if (!segment) throw new Error(`no album id in ${page.url()}`);
  return segment;
}

test("B joins an encrypted album and reads the photo; A's keyring holds only ciphertext; removing B drops her keyring entry and she gets nothing new", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await skipIntro([a, b]);
  await createAlbum(a, { name: ALBUM, file: PHOTO, colour: 13 });
  const albumId = albumIdOf(a);
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: PHOTO }) }),
  ).toBeVisible({ timeout: 60_000 });

  // A's keyring names B's entry, and the entry is X-Wing ciphertext, not the plain album key.
  await expect
    .poll(async () => (await keyringOf(a, { albumId }))?.entries.length ?? 0, { timeout: 60_000 })
    .toBeGreaterThan(0);
  const joined = await keyringOf(a, { albumId });
  const memberPaths = joined?.entries.map((entry) => entry.path) ?? [];
  expect(joined).toEqual({
    album: albumId,
    drive: expect.any(String),
    entries: memberPaths.map((path) => ({
      path,
      bytes: expect.any(Number),
      readsAsPlainKeys: false,
    })),
  });
  expect(memberPaths.every((path) => path.startsWith("/keys/"))).toBe(true);

  // A removes B.
  await a.goto("/sharing");
  await a
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: ALBUM }) })
    .click();
  const people = a.locator("section", {
    has: a.getByRole("heading", { name: copyText("album.members"), exact: true }),
  });
  await askToRemove(people, { album: ALBUM });
  await a
    .getByRole("button", { name: copyText("album.remove_2"), exact: true })
    .last()
    .click();
  await expect(a.getByText(`is no longer in ${ALBUM}`)).toBeVisible({ timeout: 60_000 });

  // The removed member's entry is gone from A's keyring.
  await expect
    .poll(
      async () =>
        (await keyringOf(a, { albumId }))?.entries.filter((entry) =>
          memberPaths.includes(entry.path),
        ).length ?? -1,
      { timeout: 60_000 },
    )
    .toBe(0);
  const kept = await keyringOf(a, { albumId });
  expect(kept?.entries.filter((entry) => memberPaths.includes(entry.path))).toEqual([]);

  // B is told it is no longer in the album, and A's later photo never reaches B.
  await expect(b.getByText(copyText("gallery.you_re_no_longer_in", { name: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await a
    .getByRole("link", { name: copyText("album.see_photos_in_this_album") })
    .first()
    .click();
  await a.setInputFiles("input[type=file]", {
    name: LATER,
    mimeType: "image/png",
    buffer: pngOf(...runColour(14)),
  });
  await expect(
    a.getByRole("button", { name: copyText("gallery.view", { name: LATER }) }),
  ).toBeVisible({ timeout: 60_000 });
  await expect(
    b.getByRole("button", { name: copyText("gallery.view", { name: LATER }) }),
  ).toHaveCount(0);
});
