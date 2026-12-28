/**
 * Two real bare instances: Ada's album has two links and she ends the second. Ben's ask through
 * the ended link is turned away and never reaches her; the first link still lets him in.
 *
 *   pnpm test:e2e-p2p e2e/p2p/end-one-link.spec.ts
 */
import type { Page } from "@playwright/test";
import type { LinkTime } from "../../apps/backend/src/membership/records.ts";
import { copyText } from "../copy.js";
import { closeInviteSheet, openInviteSheet } from "../invite-sheet.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "../hub/fixtures.ts";
import {
  askFromBox,
  askToJoin,
  chooseFirstLinkTime,
  copyFromSheet,
  createAlbum,
  pattern,
  resumeAll,
  saveSecondLink,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

const ALBUM = "End one link";

function isLinkTime(value: unknown): value is LinkTime {
  return (
    typeof value === "object" &&
    value !== null &&
    "from" in value &&
    typeof value.from === "number" &&
    "to" in value &&
    typeof value.to === "number"
  );
}

/** The link times Ada's phone saved for the album, read from its state file. */
function savedLinks(storageDir: string) {
  const text = readFileSync(resolve(storageDir, "justus.json"), "utf8");
  const found: LinkTime[] = [];
  JSON.parse(text, (key: string, value: unknown) => {
    if (key === "links" && Array.isArray(value)) {
      for (const link of value) {
        if (!isLinkTime(link)) {
          throw new Error(
            `savedLinks: entry is not a LinkTime with numeric from and to: ${JSON.stringify(link)}`,
          );
        }
        found.push(link);
      }
    }
    return value;
  });
  return found;
}

/** A link's end in ms, from its `e=` (seconds). */
function endOf(link: string): number {
  const match = /[#&]e=(\d+)/.exec(link);
  if (!match) throw new Error(`no end time in link: ${link}`);
  return Number(match[1]) * 1000;
}

test.afterEach(() => resumeAll());

/** Ada copies a 1-hour link, then the album's second one, which ends last and is listed first. Needs `saveSecondLink`. Leaves the invite sheet open. */
async function makeTwoLinks(a: Page) {
  await a.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await a
    .getByRole("link", { name: /People/ })
    .first()
    .click();
  await openInviteSheet(a);
  await chooseFirstLinkTime(a, { label: "invite_link.1_hour" });
  const linkA = await copyFromSheet(a);
  await expect(a.locator("[data-link-row]")).toHaveCount(2, { timeout: 20_000 });
  const linkB = await copyFromSheet(a);
  expect(linkB).not.toBe(linkA);
  expect(endOf(linkB)).toBeGreaterThan(endOf(linkA));
  return { linkA, linkB };
}

test("an ask through an ended link is turned away while Ada's other link lets Ben in", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await saveSecondLink(a);
  await skipIntro([a, b]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await createAlbum(a, { name: ALBUM, file: "end-one-link.png", colour: 71 });

  const { linkA, linkB } = await makeTwoLinks(a);

  const rows = a.locator("[data-link-row]");
  await expect(rows).toHaveCount(2, { timeout: 20_000 });
  // The link that ends last is listed first.
  await rows
    .first()
    .getByRole("button", { name: /^Turn off the link valid until/ })
    .click();
  await a
    .locator("wa-dialog[open]")
    .getByRole("button", { name: words("invite.turn_off"), exact: true })
    .click();
  await expect(a.getByText(words("invite_link.link_ended"), { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(rows).toHaveCount(1, { timeout: 20_000 });

  await b.goto("/join");
  await b.getByLabel(copyText("albums.invite_link")).fill(linkB);
  await askFromBox(b);
  // 60 s: the ask travels to Ada's phone, which reads and refuses it.
  const ended = b.getByRole("dialog", { name: pattern("join_request.owner_turned_off_this_link") });
  await expect(ended).toBeVisible({ timeout: 60_000 });
  // Ada's phone has answered, so a request that was going to arrive would have by now.
  await a.waitForTimeout(5000);
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toHaveCount(0);
  const saved = savedLinks(instances[0].storageDir);
  expect(saved.find((l) => l.to === endOf(linkB))?.ended).toEqual(expect.any(Number));
  const keptLink = saved.find((l) => l.to === endOf(linkA));
  expect(keptLink).toBeDefined();
  expect(keptLink).not.toHaveProperty("ended");

  await ended.getByRole("button", { name: words("invite.close") }).click();
  await b.goto("/join");
  await b.getByLabel(copyText("albums.invite_link")).fill(linkA);
  await askFromBox(b);
  await expect(b.getByRole("dialog", { name: pattern("invite.waiting_to_join") })).toBeVisible({
    timeout: 20_000,
  });
  await expect(a.getByText(copyText("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
    timeout: 60_000,
  });
  await closeInviteSheet(a);
  await a.getByRole("button", { name: copyText("album.accept_as_viewer"), exact: true }).click();
  await expect(b).toHaveURL(/\/albums\/[^/]+$/, { timeout: 60_000 });
});

test("after Ada declines Ben, her page says he can ask again with his link; ending it stops him, and he reads that Ada did not accept him", async ({
  instancePages,
}) => {
  test.setTimeout(240_000);
  const [a, b] = instancePages;
  await saveSecondLink(a);
  await skipIntro([a, b]);
  await createAlbum(a, { name: "Decline line", file: "decline-line.png", colour: 33 });
  const { linkB } = await makeTwoLinks(a);
  const rows = a.locator("[data-link-row]");
  await expect(rows).toHaveCount(2, { timeout: 20_000 });
  const endMatch = /Valid until (.+)/.exec(await rows.first().innerText());
  if (!endMatch) throw new Error("the first link row does not say when it is valid until");
  const end = endMatch[1];
  await closeInviteSheet(a);

  await askToJoin(b, { link: linkB });
  await b
    .getByRole("dialog")
    .getByRole("button", { name: copyText("add_friend_sheet.close"), exact: true })
    .click();
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Decline line" })),
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: copyText("album.decline"), exact: true }).click();
  const toast = a.locator(".justus-toast", { hasText: "Declined" });
  await expect(toast).toBeVisible();
  const line = a.locator("[data-declined-line]");
  await expect(line.getByText(pattern("album.declined_can_ask_again"))).toHaveCount(0);
  await expect(toast).toHaveCount(0, { timeout: 15_000 });
  await expect(line.getByText(pattern("album.declined_can_ask_again"))).toContainText(end, {
    timeout: 20_000,
  });

  await openInviteSheet(a);
  await rows
    .first()
    .getByRole("button", { name: /^Turn off the link valid until/ })
    .click();
  await expect(a.getByRole("dialog", { name: words("invite.end_this_link_title") })).toBeVisible();
  await expect(a.locator('wa-dialog[open] [id^="confirm-detail"]')).toHaveText(
    words("invite.end_link_detail"),
  );
  await a
    .locator("wa-dialog[open]")
    .getByRole("button", { name: words("invite.turn_off"), exact: true })
    .click();
  await expect(rows).toHaveCount(1, { timeout: 20_000 });
  await expect(line.getByText(pattern("album.declined_can_ask_again"))).toHaveCount(0);
  await expect(line).toContainText("Declined");

  await b.getByRole("button", { name: copyText("invite.ask_again"), exact: true }).click();
  const ended = b.getByRole("dialog", { name: pattern("join_request.owner_turned_off_this_link") });
  await expect(ended).toBeVisible({ timeout: 60_000 });
  await expect(ended.getByText(pattern("invite.didn_t_accept_your_request"))).toBeVisible();
  await expect(ended.getByText(words("join_request.your_request_wasn_t_answered"))).toHaveCount(0);
  await a.waitForTimeout(5000);
  await expect(
    a.getByText(copyText("album.wants_to_join", { folderName: "Decline line" })),
  ).toHaveCount(0);
});
