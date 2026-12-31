import { pickViewerItem, startAlbum } from "../album-pages.ts";
import type { Locator, Page } from "@playwright/test";
import { copyText } from "../copy.js";
import { closeInviteSheet, openInviteSheet } from "../invite-sheet.ts";
import { expect } from "../hub/fixtures.ts";
import { type HubInstance, staysOffFile } from "../hub/registry-reader.ts";
import type { CopyParams } from "../../apps/web/src/copy/fill.ts";
import { pngOf, runColour } from "../add-photos.js";
import { isPortInUse, listenerPids, portHeldBy } from "../../apps/backend/scripts/port-utils.ts";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { initialsOf } from "../../apps/web/src/utils/avatar.ts";

export async function skipIntro(pages: Page[]) {
  for (const page of pages) {
    await page.addInitScript(() => {
      localStorage.setItem("justus:welcome-seen", "1");
      localStorage.setItem("justus:terms-accepted", "1");
    });
  }
}

export interface CreateAlbumOptions {
  name: string;
  file: string;
  colour: number;
  picture?: Buffer;
  /** See `startAlbum`. */
  opener?: Locator;
}

export async function createAlbum(a: Page, options: CreateAlbumOptions) {
  const picture = options.picture ?? pngOf(...runColour(options.colour));
  await startAlbum(a, { name: options.name, opener: options.opener, holdsCopies: true });
  await a.setInputFiles("input[type=file]", {
    name: options.file,
    mimeType: "image/png",
    buffer: picture,
  });
  await expect(
    a
      .getByRole("button", { name: copyText("gallery.view", { name: options.file }) })
      .locator("img"),
  ).toBeAttached({
    timeout: 20_000,
  });
}

export async function copyInviteLink(a: Page): Promise<string> {
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await a
    .getByRole("link", { name: /People/ })
    .first()
    .click();
  await a.evaluate(() => navigator.clipboard.writeText(""));
  await openInviteSheet(a);
  await a
    .getByRole("button", {
      name: new RegExp(
        `^(${[copyText("invite.copy_invite_link"), copyText("invite.copy_link")].join("|")})$`,
      ),
    })
    .click();
  await expect
    .poll(() => a.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  const link = await a.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  expect(link).toMatch(/[#&]e=\d+/);
  await closeInviteSheet(a);
  return link;
}

export interface ChooseFirstLinkTimeOptions {
  label:
    | "invite_link.10_minutes"
    | "invite_link.1_hour"
    | "invite_link.1_day"
    | "invite_link.7_days";
}

/** Before any link: sets how long the first link lasts, through "Change how long…". */
export async function chooseFirstLinkTime(a: Page, options: ChooseFirstLinkTimeOptions) {
  await a.getByRole("button", { name: words("invite.change_what"), exact: true }).click();
  await a.getByRole("radio", { name: words(options.label), exact: true }).click();
}

/**
 * Gives the album a second link beside the first one made on `a`. The sheet makes one link at a time, but an album
 * keeps more, for example those from before a person was removed. The first save of a link's end time goes out twice,
 * the other one ending in 6 days. Call it before the page opens.
 */
export async function saveSecondLink(a: Page) {
  let isSaved = false;
  await a.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => {
      const second = isSaved ? undefined : withOtherEnd(message);
      if (second !== undefined) {
        isSaved = true;
        server.send(second);
      }
      server.send(message);
    });
    server.onMessage((message) => ws.send(message));
  });
}

/** The save of a link's end time in `message` with an end in 6 days; undefined for any other message. */
function withOtherEnd(message: string | Buffer): string | Buffer | undefined {
  // latin1 keeps every byte, and the new end has as many digits, so the lengths in the frame stay right.
  const text = typeof message === "string" ? message : message.toString("latin1");
  if (!text.includes("photos.saveInviteLink")) return undefined;
  const end = Math.floor((Date.now() + 6 * 24 * 60 * 60_000) / 1000) * 1000;
  const other = text.replace(/("expiresAt":)\d{13}/, `$1${end}`);
  if (other === text) throw new Error("withOtherEnd: no expiresAt in the save of a link");
  return typeof message === "string" ? other : Buffer.from(other, "latin1");
}

/** Taps the sheet's main copy button (the link that ends last) and returns what was copied. */
export async function copyFromSheet(a: Page): Promise<string> {
  await a.evaluate(() => navigator.clipboard.writeText(""));
  const copyLabels = [copyText("invite.copy_invite_link"), copyText("invite.copy_link")];
  const alternatives = copyLabels.join("|");
  const copyName = new RegExp(`^(${alternatives})$`);
  await a.getByRole("button", { name: copyName }).click();
  await expect
    .poll(() => a.evaluate(() => navigator.clipboard.readText()))
    .toMatch(/^https:\/\/anderscan\.github\.io\/justus\/join\/#i=/);
  return a.evaluate(() => navigator.clipboard.readText());
}

export type KeepCardId = "join_keep.download_all" | "join_keep.data_saver";

export interface AskToJoinOptions {
  link: string;
  /** The card to pick in the dialog before sending; Data saver when missing. */
  card?: KeepCardId;
}

export interface ConfirmAskToJoinOptions {
  /** The card to pick before sending; Data saver when missing, so that photos come only when opened. */
  card?: KeepCardId;
}

/** Sends from the question dialog, which Paste opens by itself. */
export async function confirmAskToJoin(b: Page, options: ConfirmAskToJoinOptions = {}) {
  const dialog = b.getByRole("dialog", { name: pattern("invite.ask_to_join") });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByText(words(options.card ?? "join_keep.data_saver"), { exact: true }).click();
  await dialog.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
}

/** On /join with a link typed in the box: its button opens the question dialog, which sends. */
export async function askFromBox(b: Page, options: ConfirmAskToJoinOptions = {}) {
  await b.getByRole("button", { name: copyText("albums.ask_to_join"), exact: true }).click();
  await confirmAskToJoin(b, options);
}

export async function askToJoin(b: Page, options: AskToJoinOptions) {
  await b.goto("/join");
  await b.getByLabel(copyText("albums.invite_link")).fill(options.link);
  await askFromBox(b, { card: options.card });
  await expect(b.getByRole("dialog", { name: pattern("invite.waiting_to_join") })).toBeVisible({
    timeout: 20_000,
  });
  await expect(b.locator("img")).toHaveCount(0, { timeout: 20_000 });
}

const catalogue: Record<string, { text: string }> = JSON.parse(
  readFileSync(new URL("../../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);

/** The catalogue text for a copy id, filled the way the app's copy() does ({name}, {n?one:other}). copy.ts does not load in Playwright (lit-html, import.meta.env). */
export function words(id: string, params: CopyParams = {}): string {
  const entry = catalogue[id];
  if (entry === undefined) throw new Error(`no copy id ${id}`);
  return entry.text.replace(
    /\{(\w+)(?:\?([^:}]*):([^}]*))?\}/g,
    (whole: string, key: string, one?: string, other?: string) => {
      const value = params[key];
      if (value === undefined) return whole;
      if (one === undefined || other === undefined) return String(value);
      return Number(value) === 1 ? one : other;
    },
  );
}

/** The text of a copy id as a pattern, anything standing for each placeholder. */
export function pattern(id: string): RegExp {
  return new RegExp(
    catalogue[id].text
      .split(/\{\w+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".+"),
  );
}

interface FriendRowOfOptions {
  name: string;
}

/** The row of a friend on the Peers page, by name: a peer row when they share an album, else a friend row. */
export function friendRowOf(page: Page, options: FriendRowOfOptions): Locator {
  const rows = page.getByRole("listitem").filter({ hasText: options.name });
  return rows.getByRole("button").first();
}

interface OpenFriendOptions {
  name: string;
}

/** Opens a friend's sheet on the Peers page. */
export async function openFriend(page: Page, options: OpenFriendOptions) {
  await page.goto("/peers");
  await friendRowOf(page, { name: options.name }).click();
  await expect(page.getByRole("dialog", { name: options.name, exact: true })).toBeVisible();
}

/** Ada may keep a friend from an earlier test (the old Ben saved as "Sam"); a saved friend hides the same-name line. */
export async function removeAllFriends(page: Page) {
  const remove = page.getByRole("button", {
    name: new RegExp(`^${pattern("settings_friends.remove_label").source}$`),
  });
  // Rows are read again after each removal, since a removal redraws the page. A row that is no friend is skipped.
  let index = 0;
  for (;;) {
    await page.goto("/peers");
    const rows = page.getByRole("listitem").getByRole("button");
    const nobody = page.getByText(words("peers.none_yet"));
    await expect(rows.first().or(nobody), "the list was read").toBeVisible({ timeout: 30_000 });
    if (index >= (await rows.count())) break;
    await rows.nth(index).click();
    await expect(page.getByRole("dialog").first()).toBeVisible();
    if ((await remove.count()) === 0) {
      index++;
      continue;
    }
    await remove.first().click();
    const confirm = page.getByRole("button", {
      name: words("settings_friends.remove"),
      exact: true,
    });
    await confirm.last().click();
    await expect(confirm, "a friend is removed").toHaveCount(0, { timeout: 60_000 });
  }
}

const paused = new Set<number>();

/** Pauses an instance's backend so the other phones lose it; returns a function that resumes it. `resumeAll()` resumes every paused instance. */
export async function pausePhone(instance: HubInstance): Promise<() => void> {
  const pids = (await listenerPids(instance.port)).map(Number);
  if (pids.length === 0) {
    throw new Error(`no process listens on port ${instance.port} (is lsof installed?)`);
  }
  if (!(await portHeldBy(instance.port, /\/apps\/backend\/dist\/main\.core\.gen\.js/))) {
    throw new Error(`port ${instance.port} is not a Justus worklet`);
  }
  for (const pid of pids) {
    process.kill(pid, "SIGSTOP");
    paused.add(pid);
  }
  return () => resume(pids);
}

const WORKLET = /\/apps\/backend\/dist\/main\.core\.gen\.js/;

/** Restarts a phone the way the app restarts: its backend stops and starts again on the same storage (the hub starts it; `beforeKill` runs first, for a change to its storage), and its page opens afresh at /index.html. */
export interface RestartPhoneOptions {
  instance: HubInstance;
  beforeKill?: () => void | Promise<void>;
}

export async function restartPhone(page: Page, options: RestartPhoneOptions) {
  const instance = options.instance;
  const old = (await listenerPids(instance.port)).map(Number);
  if (old.some((pid) => paused.has(pid))) {
    throw new Error(`${instance.id} is paused; resume it before restarting it`);
  }
  if (old.length === 0 || !(await portHeldBy(instance.port, WORKLET))) {
    throw new Error(`port ${instance.port} is not a Justus worklet`);
  }
  // The hub starts it again at once, so a change to its storage is made before the kill.
  await options.beforeKill?.();
  for (const pid of old) process.kill(pid, "SIGKILL");
  // 30 s: the worklet binds again in 0.2-0.4 s; one stuck reading an absent phone never binds.
  await expect
    .poll(
      async () => {
        const now = (await listenerPids(instance.port)).map(Number);
        return (
          now.length > 0 &&
          now.every((pid) => !old.includes(pid)) &&
          (await portHeldBy(instance.port, WORKLET))
        );
      },
      {
        message: `${instance.id} did not start again within 30 s`,
        timeout: 30_000,
        intervals: [100],
      },
    )
    .toBe(true);
  // A phone's page origin is new on every start.
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.goto("/index.html");
}

const off = new Set<HubInstance>();

/** Closes Justus on a phone: its backend stops, and stays off until `startPhone` or `startAllPhones`. */
export async function stopPhone(instance: HubInstance): Promise<void> {
  const pids = (await listenerPids(instance.port)).map(Number);
  if (pids.length === 0 || !(await portHeldBy(instance.port, WORKLET))) {
    throw new Error(`port ${instance.port} is not a Justus worklet`);
  }
  writeFileSync(staysOffFile(instance), "");
  off.add(instance);
  for (const pid of pids) process.kill(pid, "SIGKILL");
  await expect.poll(() => isPortInUse(instance.port), { timeout: 15_000 }).toBe(false);
}

/** Opens Justus again on a phone that `stopPhone` closed, on the same storage. Its open page is of the run before: load one after this. */
export async function startPhone(instance: HubInstance): Promise<void> {
  rmSync(staysOffFile(instance), { force: true });
  off.delete(instance);
  // 30 s: the worklet binds again in 0.2-0.4 s; one stuck reading an absent phone never binds.
  await expect.poll(() => portHeldBy(instance.port, WORKLET), { timeout: 30_000 }).toBe(true);
}

/** Leaves no phone off for the tests after this one. */
export async function startAllPhones(): Promise<void> {
  for (const instance of off) await startPhone(instance);
}

function resume(pids: number[]) {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGCONT");
    } catch {
      // already gone
    }
    paused.delete(pid);
  }
}

export function resumeAll() {
  resume([...paused]);
}

/** Sets the phone's name and returns the name it had before. */
export interface SetNameOptions {
  name: string;
}

export async function setName(page: Page, options: SetNameOptions): Promise<string> {
  await page.goto("/settings");
  const field = page.getByRole("textbox", { name: copyText("settings.your_name"), exact: true });
  // The field stays off until the saved name has loaded, so a fill cannot land on the old name.
  await expect(field).toBeEnabled();
  const was = await field.inputValue();
  // A phone named by an earlier run (--repeat-each) keeps its name; filling it again appends.
  if (was !== options.name) {
    await field.fill(options.name);
    await page.getByRole("button", { name: copyText("settings.save"), exact: true }).click();
  }
  await expect(field).toHaveValue(options.name);
  // Settings draws the saved name as avatar initials; the field alone only echoes the typing, so
  // the phone could still send its phone name in a join request.
  await expect(page.locator(".ui-avatar-lg")).toHaveText(initialsOf(options.name));
  return was;
}

export async function closePhoto(page: Page) {
  await page.getByRole("button", { name: copyText("lightbox.close") }).click();
  await expect(page.locator("[data-lightbox]")).toHaveCount(0);
}

/** Picks Details from the viewer's More options menu and returns the sheet it opens. */
export async function openDetails(page: Page) {
  await pickViewerItem(page, { id: "lightbox.details" });
  const dialog = page.getByRole("dialog", { name: words("lightbox.details") });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** The names the Details sheet lists as having the full photo: this phone first, then the others. */
export function namesWithIt(sheet: Locator): Locator {
  return sheet.locator("[data-has-it] .text-fg");
}

/** Presses Close on the Details sheet and waits until the sheet is gone. */
export async function closeDetails(page: Page) {
  const dialog = page.getByRole("dialog", { name: words("lightbox.details") });
  await dialog.getByRole("button", { name: words("photo_holders.close") }).click();
  await expect(dialog).toHaveCount(0);
}
