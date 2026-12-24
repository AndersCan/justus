/**
 * Three phones: Ada's photo reaches Ben, not Cy, who asks to join, reaches Ada's phone, and is refused. Every peer address must be a test phone; no page reaches beyond its own. Run `pnpm test:e2e-p2p -g "no server"`. A new network dependency fails here: change `addresses.ts` only with the owner's yes and the privacy page.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import { addressReport } from "../hub/addresses.ts";
import type { HubInstance } from "../hub/registry-reader.ts";
import { noisePng } from "../add-photos.js";
import {
  askToJoin,
  closePhoto,
  copyInviteLink,
  createAlbum,
  setName,
  skipIntro,
  words,
} from "./steps.ts";

declare global {
  interface Window {
    __justusBlocked: (url: string) => void;
  }
}

type PhoneLog = Parameters<typeof addressReport>[0]["phones"][number]["log"];

const FILE = "no-server.png";

function isCounts(value: unknown): value is Record<string, number> {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.values(value).every((count) => typeof count === "number")
  );
}

function isPhoneLog(value: unknown): value is PhoneLog {
  return (
    typeof value === "object" &&
    value !== null &&
    "bound" in value &&
    isCounts(value.bound) &&
    "sent" in value &&
    isCounts(value.sent) &&
    "streams" in value &&
    isCounts(value.streams)
  );
}

/** Every URL the phone's page asked for, or was stopped from asking for, outside its own phone. */
async function watchPage(page: Page, instance: HubInstance): Promise<string[]> {
  const own = new URL(instance.url).host;
  const outside: string[] = [];
  function note(url: string): void {
    if (!/^(https?|wss?):/.test(url)) return; // data:, blob:, about:, and CSP's "inline"/"eval"
    if (new URL(url).host !== own) outside.push(url);
  }
  page.context().on("request", (request) => note(request.url()));
  page.on("websocket", (ws) => note(ws.url()));
  await page.context().exposeFunction("__justusBlocked", note);
  await page
    .context()
    .addInitScript(() =>
      document.addEventListener("securitypolicyviolation", (e) =>
        window.__justusBlocked(e.blockedURI),
      ),
    );
  return outside;
}

/** True when any file under `dir` contains `mark`. */
function holds(dir: string, mark: Buffer): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return holds(path, mark);
    return entry.isFile() && statSync(path).size > 0 && readFileSync(path).includes(mark);
  });
}

async function addressesOf(page: Page, instance: HubInstance): Promise<PhoneLog> {
  const response = await page.context().request.get(new URL("/__state", instance.url).href);
  const body: unknown = await response.json();
  const isObject = typeof body === "object" && body !== null;
  if (!isObject || !("addresses" in body)) {
    throw new Error(`${instance.url}/__state has no addresses`);
  }
  if (!isPhoneLog(body.addresses)) {
    throw new Error(`${instance.url}/__state addresses are not a phone log`);
  }
  return body.addresses;
}

test("runs with no server: Ada's photo stays on Ben's phone and every phone and page stays inside the test network", async ({
  instancePages,
  instances,
}, testInfo) => {
  // 240 s: three phones, an invite, an ask.
  test.setTimeout(240_000);
  const since = Date.now();
  const ALBUM = `No server trip ${testInfo.repeatEachIndex + 1}`;
  const [a, b, c] = instancePages;
  const outsidePages = await Promise.all(instancePages.map((p, i) => watchPage(p, instances[i])));

  await skipIntro([a, b, c]);
  await setName(a, { name: "Ada" });
  await setName(b, { name: "Ben" });
  await setName(c, { name: "Cy" });
  await createAlbum(a, { name: ALBUM, file: "no-server-cover.png", colour: 71 });
  await a.setInputFiles("input[type=file]", {
    name: FILE,
    mimeType: "image/png",
    buffer: noisePng(64, 64),
  });
  // 20 s: the photo is encoded and added.
  await expect(
    a.getByRole("button", { name: words("gallery.view", { name: FILE }) }).locator("img"),
  ).toBeAttached({ timeout: 20_000 });

  // 32 bytes of the display copy: noise, so found nowhere else.
  await a.getByRole("button", { name: words("gallery.view", { name: FILE }) }).click();
  const src = await a.locator("[data-open-photo]").getAttribute("src");
  if (!src) throw new Error("no lightbox image src");
  // The page reads it: the phone's photo route answers Playwright's own client with a doubled Content-Length.
  const copy = Buffer.from(
    await a.evaluate(async (url) => {
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
    }, src),
    "base64",
  );
  const mark = copy.subarray(Math.floor(copy.length / 2), Math.floor(copy.length / 2) + 32);
  await closePhoto(a);

  const link = await copyInviteLink(a);
  await askToJoin(b, { link });
  // 60 s: the ask travels over the hub to Ada's phone.
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: ALBUM })).first(),
  ).toBeVisible({ timeout: 60_000 });
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  await a
    .getByRole("link", { name: words("album.see_photos_in_this_album") })
    .first()
    .click();
  const benPhoto = b.getByRole("button", { name: words("gallery.view", { name: FILE }) });
  // 60 s: the album and its photo sync to Ben's phone after Ada accepts.
  await expect(benPhoto).toBeVisible({ timeout: 60_000 });
  await benPhoto.click();

  await askToJoin(c, { link });
  await a
    .getByRole("link", { name: words("gallery.invite_members") })
    .first()
    .click();
  // 60 s: Cy's ask (Ben's is answered) reaches Ada's phone, so Cy's phone was connected to hers.
  await expect(
    a.getByText(words("album.wants_to_join", { folderName: ALBUM })),
    "Cy's ask reached Ada's phone",
  ).toHaveCount(1, { timeout: 60_000 });

  await expect
    .poll(() => holds(instances[1].storageDir, mark), {
      message: "Ben's phone holds the photo's bytes (the search itself works)",
      // 20 s: his spool and store write the file just after his phone shows it.
      timeout: 20_000,
    })
    .toBe(true);
  expect(
    holds(instances[2].storageDir, mark),
    "Cy's phone is connected and asked, but holds none of the photo's bytes",
  ).toBe(false);

  function read() {
    return Promise.all(instancePages.map((p, i) => addressesOf(p, instances[i])));
  }
  const first = await read();
  const second = await read();
  const interfaces = Object.values(networkInterfaces()).flatMap((list) => list ?? []);
  const here = new Set(["127.0.0.1", "::1", ...interfaces.map((iface) => iface.address)]);
  const names = ["Ada", "Ben", "Cy"];
  const outside = addressReport({
    since,
    here,
    // The fourth phone is in no album here, but the phones stay connected to it from earlier specs.
    phones: [...names, "Dee"].map((name, i) => ({
      name,
      log: { ...second[i], bound: { ...first[i].bound, ...second[i].bound } },
    })),
  });
  expect(
    outside,
    "every address a phone used is a lookup packet or a phone of the test network",
  ).toEqual([]);
  for (const [i, name] of names.entries()) {
    expect(
      Object.values(second[i].streams).some((last) => last >= since),
      `${name}'s phone has a connection this run checks`,
    ).toBe(true);
  }
  for (const [i, name] of names.entries()) {
    expect(outsidePages[i], `${name}'s page asked for nothing outside its phone`).toEqual([]);
  }

  // Clean-up, so later specs meet no open ask.
  await a.getByRole("button", { name: words("album.decline"), exact: true }).click();
  // 20 s: the decline reaches the card and removes it.
  await expect(a.getByText(words("album.wants_to_join", { folderName: ALBUM }))).toHaveCount(0, {
    timeout: 20_000,
  });
});
