/** Ada makes her old phone a backup with the code it shows; it saves her albums, and she picks which: `pnpm test:e2e-p2p -g "old phone"`. */
import { expect, test } from "../hub/fixtures.ts";
import { addComputer, COMPUTERS, makeNew, putAllBack } from "./computer-steps.ts";
import { createAlbum, setName, skipIntro, words } from "./steps.ts";

test.afterEach(putAllBack);

test("Ada's old phone saves her albums as a computer does, and she picks which", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const [ada, , oldPhone] = instancePages;
  for (const instance of [instances[0], instances[2]]) await makeNew(instance);
  const run = Date.now().toString(36);
  const album = `Garden ${run}`;
  await skipIntro([ada, oldPhone]);
  await setName(ada, { name: "Ada" });
  await oldPhone.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await createAlbum(ada, { name: album, file: `garden-${run}.png`, colour: 47 });

  await addComputer(ada, { mac: oldPhone });
  await expect(ada.getByTestId("phone-glyph").first()).toBeVisible();

  await oldPhone.goto(COMPUTERS);
  const startOver = words("own_computers.start_over", { here: words("storage.this_phone") });
  await expect(oldPhone.getByRole("button", { name: startOver, exact: true })).toBeVisible();
  const saved = oldPhone.getByRole("switch", { name: album });
  await expect(saved).toBeChecked();
  await saved.click();
  await expect(saved).not.toBeChecked();
  const allBut = words("own_computers.has_all_but_albums", { n: 1 });
  await expect(ada.getByText(allBut).first()).toBeVisible({ timeout: 30_000 });
});
