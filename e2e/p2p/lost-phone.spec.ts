/** Ada lost her phone, and a new one gets her albums from her own computer; the old phone says no or yes: `pnpm test:e2e-p2p -g "new phone"`. */
import type { Page } from "@playwright/test";
import type { HubInstance } from "../hub/registry-reader.ts";
import { expect, test } from "../hub/fixtures.ts";
import {
  addComputer,
  appAddress,
  button,
  COMPUTERS,
  makeNew,
  newPhoneLink,
  putAllBack,
  THIS_COMPUTER,
} from "./computer-steps.ts";
import { createAlbum, pattern, setName, skipIntro, startPhone, stopPhone, words } from "./steps.ts";

interface Story {
  ada: Page;
  mac: Page;
  newPhone: Page;
  oldInstance: HubInstance;
  newInstance: HubInstance;
  album: string;
  file: string;
}

interface StoryOptions {
  pages: Page[];
  instances: HubInstance[];
  colour: number;
}

/** Ada has an album with a photo, also on her computer, and a phone out of the box. */
async function begin(options: StoryOptions): Promise<Story> {
  const { pages, instances, colour } = options;
  const [ada, , newPhone] = pages;
  const [oldInstance, , newInstance] = instances;
  // The hub runs the last one as a computer, the others as phones.
  const mac = pages.at(-1);
  const computer = instances.at(-1);
  if (mac === undefined || computer === undefined) throw new Error("no computer");
  for (const instance of [oldInstance, newInstance, computer]) await makeNew(instance);
  const run = Date.now().toString(36);
  const album = `Garden ${run}`;
  const file = `garden-${run}.png`;
  await skipIntro([ada, mac]);
  await mac.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await setName(ada, { name: "Ada" });
  await createAlbum(ada, { name: album, file, colour });
  await addComputer(ada, { mac });
  return { ada, mac, newPhone, oldInstance, newInstance, album, file };
}

/** Taps Get albums in the sheet that asks, and closes the one that says they come. */
async function getAlbums(newPhone: Page): Promise<void> {
  const sheet = newPhone.locator("dialog[open]");
  await expect(sheet.locator("h3")).toHaveText(pattern("new_phone.get_from"));
  await sheet.locator("[data-get-albums]").click();
  await expect(sheet.locator("h3")).toHaveText(words("new_phone.coming_back"), { timeout: 60_000 });
  await sheet.getByRole("button", { name: words("invite.close"), exact: true }).click();
}

/** The new phone shows the album and its photo, and says that it can only look. */
async function seesAlbum(story: Story): Promise<void> {
  const { newPhone, album, file } = story;
  await expect(newPhone.locator("[data-phone-notice]")).toHaveText(pattern("new_phone.look_until"));
  await newPhone.getByText(album).first().click({ timeout: 60_000 });
  const photo = newPhone.getByRole("button", { name: words("gallery.view", { name: file }) });
  await expect(photo.locator("img")).toBeAttached({ timeout: 60_000 });
}

interface StoppedOptions {
  title: string;
}

/** The phone shows only what happened to it: no album, no tabs. */
async function showsOnly(phone: Page, options: StoppedOptions): Promise<void> {
  const stopped = phone.locator("[data-phone-stopped]");
  await expect(stopped.locator("h1")).toHaveText(words(options.title), { timeout: 60_000 });
  await expect(phone.getByRole("navigation")).toHaveCount(0);
  await expect(phone.locator("[data-phone-notice]")).toHaveCount(0);
}

interface StartOverOptions {
  instance: HubInstance;
}

/** Starts over on a phone that was stopped: it is as new once Justus opens again. */
async function startOver(phone: Page, options: StartOverOptions): Promise<void> {
  const { instance } = options;
  await button(phone, { id: "new_phone.start_over" }).click();
  await button(phone, { id: "own_computers.delete_everything" }).click();
  await expect(phone.locator("[data-reopen]")).toBeVisible();
  await stopPhone(instance);
  await startPhone(instance);
  await phone.goto("/albums");
  await expect(phone.getByText(words("albums.join_with_an_invite_link")).first()).toBeVisible();
  await expect(phone.locator("[data-phone-stopped]")).toHaveCount(0);
}

test.afterEach(putAllBack);

test("a new phone gets Ada's albums from her computer, and loses them when the old phone says no", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const story = await begin({ pages: instancePages, instances, colour: 43 });
  const { ada, mac, newPhone, newInstance, album } = story;

  await skipIntro([newPhone]);
  await newPhone.goto(appAddress(await newPhoneLink(mac)));
  await getAlbums(newPhone);
  await seesAlbum(story);
  await expect(mac.locator("[data-named-phone]")).toBeVisible();

  const question = ada.locator("dialog[open]");
  await expect(question.locator("h3")).toHaveText(words("new_phone.is_it_yours"), {
    timeout: 60_000,
  });
  await question.locator("[data-not-mine]").click();
  await showsOnly(newPhone, { title: "new_phone.refused" });
  await expect(mac.locator("[data-computer-owner]")).toHaveText(
    words("own_computers.removed_by", { name: "Ada", ...THIS_COMPUTER }),
    { timeout: 60_000 },
  );
  await expect(mac.locator("[data-new-phone-code]")).toHaveCount(0);
  await ada.goto("/albums");
  await expect(ada.getByText(album).first()).toBeVisible();

  await startOver(newPhone, { instance: newInstance });
  await expect(newPhone.getByText(album)).toHaveCount(0);
});

test("a new phone is Ada's once her old phone says yes, and the old one can start over", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const story = await begin({ pages: instancePages, instances, colour: 47 });
  const { ada, mac, newPhone, oldInstance, album, file } = story;

  const link = await newPhoneLink(mac);
  await newPhone.goto("/");
  await button(newPhone, { id: "terms.agree" }).click();
  await button(newPhone, { id: "welcome.skip" }).click();
  await newPhone.locator("[data-had-justus]").click();
  await newPhone.getByLabel(words("own_computers.or_paste")).fill(link);
  await getAlbums(newPhone);
  await seesAlbum(story);

  await ada.locator("dialog[open] [data-is-mine]").click({ timeout: 60_000 });
  await showsOnly(ada, { title: "new_phone.moved" });
  await expect(newPhone.locator("[data-phone-notice]")).toHaveCount(0, { timeout: 60_000 });
  await newPhone.goto("/albums");
  await newPhone.getByText(album).first().click();
  // Nobody is Admin of it any more, and there is nobody to ask along: she makes an ordinary new one from there.
  await expect(newPhone.locator("[data-led-by-lost-phone]")).toHaveText(
    words("new_phone.was_admin"),
  );
  const opener = newPhone.locator("[data-new-album-instead]");
  await expect(opener).toHaveText(words("gallery.new_album"));
  const added = `after-${file}`;
  const next = `Next ${album}`;
  await createAlbum(newPhone, { name: next, file: added, colour: 53, opener });
  await mac.goto("/albums");
  await mac.getByText(next).first().click({ timeout: 60_000 });
  const onMac = mac.getByRole("button", { name: words("gallery.view", { name: added }) });
  await expect(onMac).toBeVisible({ timeout: 60_000 });
  // She did not type a name on it: it has the one she had.
  await newPhone.goto("/settings");
  const name = newPhone.getByRole("textbox", { name: words("settings.your_name"), exact: true });
  await expect(name).toHaveValue("Ada");
  await mac.goto(COMPUTERS);
  await expect(mac.locator("[data-computer-owner]")).toHaveText(
    words("own_computers.of_person", { name: "Ada" }),
  );
  await expect(mac.locator("[data-named-phone]")).toHaveCount(0);

  await startOver(ada, { instance: oldInstance });
  await expect(ada.getByText(album)).toHaveCount(0);
});
