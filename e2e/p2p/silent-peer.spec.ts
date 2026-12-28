/**
 * Two real bare instances: Ben's phone drops off without saying goodbye (SIGSTOP), and Ada's
 * Members list marks him as not connected within 20 s, not the 17-18 s the default timeout took.
 */
import { expect, test } from "../hub/fixtures.ts";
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

const ALBUM = "Silent Lake";

test.afterEach(() => resumeAll());

test("Ben's phone drops off without a goodbye: Ada's Members shows him not connected within 20 s", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(300_000);
  const [a, b] = instancePages;
  if (!a || !b) throw new Error("two instance pages are needed");
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: "silent-lake.png", colour: 41 });
  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: ALBUM })),
    "join · Ada: request",
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  await expect(b, "join · Ben: album opens").toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members"), exact: true }),
  });
  const benPresence = members
    .locator("[data-member-key]", { hasText: "Ben" })
    .locator("[data-member-presence]");
  await expect(benPresence, "join · Ada's Members: Ben's row is connected").toHaveCount(0, {
    timeout: 60_000,
  });

  const resumeBen = await pausePhone(instances[1]);
  try {
    // 20 s: the connection times out after 12 s of silence, then the row shows Ben as not connected.
    await expect(benPresence, "Ben silent · Ada's Members: Ben's row").toHaveCount(1, {
      timeout: 20_000,
    });
  } finally {
    resumeBen();
  }
});
