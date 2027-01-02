/** Steps on and with somebody's own computer, for the specs that use one. */
import type { Locator, Page } from "@playwright/test";
import { mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { expect } from "../hub/fixtures.ts";
import type { HubInstance } from "../hub/registry-reader.ts";
import { startPhone, stopPhone, words } from "./steps.ts";

export const COMPUTERS = "/settings/computers";

export function button(page: Page, options: { id: string }) {
  return page.getByRole("button", { name: words(options.id), exact: true });
}

/** What a computer calls itself in a text. A phone that was added uses "storage.this_phone" there. */
export const THIS_COMPUTER = { here: words("storage.this_computer") };

/** The link under the code that shows. */
async function linkUnder(mac: Page, options: { code: string }): Promise<string> {
  await expect(mac.getByRole("img", { name: words(options.code) })).toBeVisible();
  await button(mac, { id: "invite.copy_link" }).click();
  return mac.evaluate(() => navigator.clipboard.readText());
}

/** The link under the code the computer shows. */
async function computerLink(mac: Page): Promise<string> {
  await mac.goto(COMPUTERS);
  await button(mac, { id: "own_computers.show_code" }).click();
  return linkUnder(mac, { code: "own_computers.qr_code" });
}

/** The link a computer shows for a new phone. */
export async function newPhoneLink(mac: Page): Promise<string> {
  await mac.goto(COMPUTERS);
  await mac
    .locator("[data-new-phone-code]")
    .getByRole("button", { name: words("new_phone.show_code"), exact: true })
    .click();
  return linkUnder(mac, { code: "new_phone.qr_code" });
}

interface SameIdOptions {
  /** The page of the computer. */
  mac: Page;
}

/** Before the person agrees, the phone and the computer show the same ID for the computer. */
async function expectSameId(sheet: Locator, options: SameIdOptions): Promise<void> {
  const shown = sheet.locator("[data-id-words]");
  await expect(shown).toHaveText(/^[a-z]+( [a-z]+){5}$/);
  await expect(options.mac.locator("[data-id-words]")).toHaveText(await shown.innerText());
}

/** The address the join page hands the app for a link: the same fields in this form. */
export function appAddress(link: string): string {
  return `/join?${link.slice(link.indexOf("#") + 1)}`;
}

interface AddComputerOptions {
  mac: Page;
}

export async function addComputer(ada: Page, options: AddComputerOptions): Promise<void> {
  const { mac } = options;
  await ada.goto(appAddress(await computerLink(mac)));
  const sheet = ada.locator("dialog[open]");
  await expectSameId(sheet, { mac });
  await sheet.getByRole("button", { name: /^Add / }).click();
  await expect(sheet.locator("[data-add-steps]")).toContainText(
    words("own_computers.is_added", { name: "" }),
    { timeout: 60_000 },
  );
  await sheet.getByRole("button", { name: words("invite.close"), exact: true }).click();
  await expect(mac.locator("[data-computer-owner]")).toHaveText(
    words("own_computers.of_person", { name: "Ada" }),
    { timeout: 60_000 },
  );
  await expect(ada.locator("[data-own-computer]")).toContainText(
    words("own_computers.has_everything_here"),
    { timeout: 60_000 },
  );
}

const putAside = new Map<HubInstance, string>();

/** Makes a phone or computer as good as new: what earlier tests left on it is put aside, until `putAllBack`. */
export async function makeNew(instance: HubInstance): Promise<void> {
  const { storageDir } = instance;
  const aside = `${storageDir}.aside`;
  await stopPhone(instance);
  renameSync(storageDir, aside);
  putAside.set(instance, aside);
  for (const dir of ["cache", "inbox"]) mkdirSync(join(storageDir, dir), { recursive: true });
  await startPhone(instance);
}

/** Leaves every phone as the tests before this one left it. */
export async function putAllBack(): Promise<void> {
  for (const [instance, aside] of putAside) {
    await startPhone(instance);
    await stopPhone(instance);
    rmSync(instance.storageDir, { recursive: true, force: true });
    renameSync(aside, instance.storageDir);
    putAside.delete(instance);
    await startPhone(instance);
  }
}
