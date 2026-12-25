// Two real bare instances. Run: pnpm test:e2e-p2p e2e/p2p/new-album-from-album.spec.ts
import { copyText } from "../copy.js";
import { expect, test } from "../hub/fixtures.ts";
import { askToJoin, copyInviteLink, createAlbum, setName, skipIntro } from "./steps.ts";

const ALBUM = "Hytta";
const NEW_ALBUM = "Hytta again";

test("Ben starts a new album with the people of Ada's, and Ada joins it", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [ada, ben] = instancePages;
  await skipIntro([ada, ben]);
  await setName(ada, { name: "Ada" });
  await setName(ben, { name: "Ben" });
  await createAlbum(ada, { name: ALBUM, file: "hytta.png", colour: 81 });
  const link = await copyInviteLink(ada);
  await askToJoin(ben, { link });
  // 60 s: the join request travels over the hub to Ada's phone.
  await ada
    .getByRole("button", { name: copyText("album.accept_as_collaborator"), exact: true })
    .click({ timeout: 60_000 });
  await expect(ben).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });

  await ben.goto("/sharing");
  await ben
    .getByRole("link", { name: copyText("albums.invite_members_of", { name: ALBUM }) })
    .click();
  // The menu keeps what it opened with, and offers a new album once Ada's phone has said who she is.
  await expect(ben.getByRole("listitem").getByRole("button", { name: /Ada/ })).toBeVisible({
    timeout: 60_000,
  });
  const more = ben.getByRole("button", { name: copyText("album.more_options") });
  await expect(more).toBeEnabled({ timeout: 30_000 });
  await more.click();
  await ben.getByText(copyText("album_from_album.menu"), { exact: true }).click();
  const sheet = ben.getByRole("dialog", {
    name: copyText("album_from_album.title", { album: ALBUM }),
  });
  await expect(sheet.getByRole("checkbox", { name: "Ada" })).toBeChecked();
  await sheet.getByLabel(copyText("album_from_album.name")).fill(NEW_ALBUM);
  await sheet.getByRole("button", { name: copyText("album_from_album.create") }).click();
  await expect(ben.getByRole("heading", { name: NEW_ALBUM })).toBeVisible();
  await expect(
    ben.getByText(copyText("album_from_album.asked", { names: "Ada", album: NEW_ALBUM })),
  ).toBeVisible({ timeout: 30_000 });

  await ada.goto("/sharing");
  await ada
    .getByRole("button", { name: copyText("albums.join", { albumName: NEW_ALBUM }) })
    .click({ timeout: 30_000 });
  await expect(ada.getByRole("heading", { name: NEW_ALBUM })).toBeVisible({ timeout: 60_000 });
});
