/**
 * The release walk: Ada (web, in Chromium) makes an album and copies her invite link. Ben (the release
 * APK on an emulator) opens it in Chrome, taps Open in Justus, asks to join, Ada accepts, and Ben sees
 * her photo, opens it, and Ada's photo says it is on Ben's phone. Then Ada's phone goes off and Ben's
 * Members list says so, and back. Ben opens Leave album and the Keep button holds the sheet's words.
 * Ada removes Ben and adds a photo, and his storage is read again.
 * Ben's app is recorded from its start (apk-network.mjs), and its storage is read before Ada accepts
 * and after Ben opens her photo (apk-storage.mjs). Run through
 * `JUSTUS_WALK=1 bash scripts/maestro-e2e.sh` (or the release-walk workflow).
 * Ben's words come from the copy catalogue by id, never as English written here.
 */
// @ts-nocheck: the p2p steps are untyped
import {
  askToJoin,
  closePhoto,
  copyInviteLink,
  createAlbum,
  pattern,
  pausePhone,
  resumeAll,
  setName,
  skipIntro,
} from "../p2p/steps";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { copyApkStorage, secretsIn } from "./apk-storage.mjs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { expect, test } from "@playwright/test";
import { recordApkNetwork, traceFacts } from "./apk-network.mjs";
import { networkInterfaces, tmpdir } from "node:os";
import { apkAddressReport } from "../hub/apk-trace.mjs";
import { noisePng } from "../add-photos";

const catalogue = JSON.parse(
  readFileSync(new URL("../../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);
const words = (id, params = {}) =>
  catalogue[id].text.replace(/\{(\w+)\}/g, (whole, k) => String(params[k] ?? whole));
// Maestro reads text as a regular expression: match the words exactly.
const exact = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The text of an id up to its first placeholder, then anything.
const startsWith = (id) => exact(catalogue[id].text.split("{")[0]) + ".*";

const ADA = "Ada";
const phoneOff = (when) =>
  words("people.phone_off_last_seen", { when: words("people.last_seen", { when }) });
// Off for 30-60 s reads "just now", then "1 min ago": the two cover the first 2 minutes.
const OFF_WORDS = [phoneOff(words("time.just_now")), phoneOff(words("time.min_ago", { min: 1 }))];
// Maestro reads the whole Members row as one text, so match the words inside it, exactly once. Never a
// prefix such as "Phone off.*": it would match the footer's "Phone off means ...". Starting at Ada's name,
// not followed by a comma, keeps the status line "<name>, Phone off, ..." from matching.
const OFF_ANY = OFF_WORDS.map(exact).join("|");
const ROW_ONCE = `${exact(ADA)}(?!, )(?!.*(?:${OFF_ANY}).*(?:${OFF_ANY})).*(?:${OFF_ANY}).*`;
const CONNECTED_NOW = words("gallery.connected_now", { connected: 1 });

const ALBUM = "Walk";
const PHOTO = "walk.png";
const AFTER = "after-the-remove.png";
const HELD_MS = 40_000;
const HELD_SECONDS = HELD_MS / 1000;
const BEN = "Ben";
const SUMMER = "Summer";
const SUMMER_PHOTO = "summer.png";
const LEAVE_TITLE = words("album.leave", { name: ALBUM });
// Ben added nothing to the album.
const LEAVE_DETAIL =
  words("album.leave_no_photos_added") + words("album.leave_come_back", { adminName: ADA });
// The invite page's button is page copy, not an app catalogue entry.
const OPEN = exact(
  /<a id="open"[^>]*>([^<]+)<\/a>/.exec(
    readFileSync(new URL("../../docs/site/public/join/index.html", import.meta.url), "utf8"),
  )[1],
);

const APP = "no.cankode.justus";
const adb = process.env.JUSTUS_WALK_ADB ?? "adb";
const serial = process.env.JUSTUS_WALK_SERIAL;
const out = process.env.JUSTUS_WALK_OUT;

const STEPS = [
  `Ada makes the album “${ALBUM}” with one photo (Chromium)`,
  "Ada copies her invite link",
  "Ben opens Ada's link in Chrome; the invite page shows Open in Justus",
  `Ben taps Open in Justus; after the welcome Justus asks to join this album`,
  "Ben asks to join",
  "Ada sees Ben's request; Ben's phone, waiting, holds no album key and no photo; Ada accepts",
  "Ben sees Ada's photo",
  "Ben opens Ada's photo; his phone now holds the album key and the photo",
  `Ada reads “${words("holders.on_and_your_phone", { names: `${BEN}'s` })}” on her photo`,
  `Ada's phone goes off; with her photo open the page behind is out of reach; Ben closes it, opens Members and reads “${OFF_WORDS[0]}” or “${OFF_WORDS[1]}” once`,
  `Ada's phone comes back; Ben's album reads “${CONNECTED_NOW}”`,
  `Ben opens Leave album; TalkBack's tree holds “${LEAVE_TITLE}” and its text on the focused Keep`,
  `Ada removes Ben and adds a photo; ${HELD_SECONDS} s later Ben's phone, still connected, holds nothing of it, and still holds the photo he opened`,
  `Ada makes “${SUMMER}” with a photo Ben never opens; Ben asks through her link on his phone and Ada lets him in`,
  `Ada hands ${SUMMER} to Ben from his Members row; it leaves her phone`,
  `Cy (Chromium) asks with ${SUMMER}'s link, which Ben holds after the handover; Ben sees Cy's three words and accepts on his phone`,
  `With Ada's phone off, Cy opens Ada's photo: “${words("holders.on_and_your_phone", { names: `${BEN}'s` })}”`,
  "Ben's APK sent only to Ada's and Cy's public host and DHT nodes, from its start to the end of the walk",
].map((name) => ({ name, result: "not run", ms: 0, error: "" }));

let record = "";

function summary() {
  const failed = STEPS.findIndex((s) => s.result === "FAILED");
  const title =
    failed === -1 ? "Release walk: passed" : `Release walk: FAILED at step ${failed + 1}`;
  const rows = STEPS.map((s, i) => {
    const time = s.result === "not run" ? "" : `${Math.round(s.ms / 1000)} s`;
    return `| ${i + 1} | ${s.name} | ${s.result} | ${time} |`;
  });
  const errors = STEPS.flatMap((s, i) => (s.error ? [`Step ${i + 1}: ${s.error}`] : []));
  return [
    `### ${title}`,
    "| # | Step | Result | Time |",
    "|---|------|--------|------|",
    ...rows,
    "",
    ...errors,
    ...(record ? [record, ""] : []),
    "Screenshots: download `release-walk`, see walk/maestro/<flow>/ (ben-<n>-<step>.png under takeScreenshot/, Maestro's failure shot beside it).",
    "",
  ].join("\n");
}

async function step(n, fn) {
  const s = STEPS[n - 1];
  const started = Date.now();
  s.result = "FAILED";
  try {
    await test.step(s.name, fn);
    s.result = "pass";
  } catch (error) {
    // Playwright colours its messages; keep the first line and the locator it waited for.
    const lines = stripVTControlCharacters(String(error?.message ?? error)).split("\n");
    s.error = [lines[0], lines.find((l) => l.trim().startsWith("Locator:"))?.trim()]
      .filter(Boolean)
      .join(" ");
    throw error;
  } finally {
    s.ms = Date.now() - started;
  }
}

async function boundAddresses(page) {
  return Object.keys((await adaState(page)).addresses.bound);
}

/** Each `host:port` a phone announced on the DHT, noted when it is read (a mapped port can change between reads). */
const announcedSeen = new Set();
/** The public hosts those phones announce. Ben's stream to one of them on any port is Ada's or Cy's: NAT mapped ports are not announced. */
const announcedHostsSeen = new Set();

async function noteAnnounced(...pages) {
  for (const page of pages) {
    const { host, port } = (await adaState(page)).announced;
    announcedSeen.add(`${host}:${port}`);
    announcedHostsSeen.add(host);
  }
}

/** One diagnostic field: a label and its values. */
function listed(options) {
  const text = options.values.join(", ");
  return `${options.label}: ${text}`;
}

async function noop() {}

/** Reads a live phone's announced pair every 300 ms, so a mapping that changes mid-walk is still noted. Returns the stop. */
function watchAnnounced(page) {
  const watch = { running: true, error: undefined };
  const loop = (async () => {
    while (watch.running && watch.error === undefined) {
      watch.error = await noteAnnounced(page).then(
        () => undefined,
        (error: unknown) => error,
      );
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  })();
  // Resolves to the first read error, if one happened; the caller decides where it ends.
  return async () => {
    watch.running = false;
    await loop;
    return watch.error;
  };
}

/** How many worklets run on the runner: the e2e server starts two (scripts/e2e-server.mjs:25 and the spawns after it). */
function workletsOnRunner() {
  const processes = spawnSync("ps", ["-eo", "args="], { encoding: "utf8" }).stdout;
  // A worklet's command starts with the bare runtime and runs the bundle; a shell that merely names the bundle does not.
  return processes.split("\n").filter((args) => /^\S*bare\S*\s.*main\.core\.gen\.js/.test(args))
    .length;
}

async function adaState(page) {
  const response = await page.context().request.get(new URL("/__state", page.url()).href);
  return response.json();
}

// What a phone holding Ada's album stores: its key and a slice of each file her phone keeps for it.
async function albumSecrets(page) {
  const id = new URL(page.url()).pathname.split("/").pop();
  const folder = (await adaState(page)).folders.find((f) => f.id === id);
  const dir = new URL(`../../.dev-e2e/empty/cache/photos/${id}/`, import.meta.url);
  const photos = readdirSync(dir).map((name) => {
    const file = readFileSync(new URL(name, dir));
    const from = file.length < 256 ? 0 : Math.floor(file.length / 4);
    return { label: "photo", bytes: file.subarray(from, from + 256) };
  });
  if (photos.length === 0) throw new Error("Ada's phone keeps no photo file to look for");
  return [{ label: "album key", hex: folder?.shareKey }, ...photos];
}

// Where the secrets show up in a fresh copy of Ben's app storage. The copy never leaves this run.
async function onBensPhone(secrets) {
  const dir = mkdtempSync(join(tmpdir(), "ben-storage-"));
  try {
    const { error } = await copyApkStorage({ adb, serial, app: APP, dir });
    if (error) throw new Error(error);
    return secretsIn(dir, secrets);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// "label: path" lines as one sentence; a cached photo's file name is the album key in base64: never print it.
function placesOf(found) {
  const places = found.map((f) => f.replace(": ", " in ").replace(/[\w-]{40,}/g, "<name>"));
  return [...new Set(places)].join("; ");
}

// Ben's phone: one short Maestro flow, no shell. The flow's own timeouts are the step budget.
function ben(flow, env, budgetMs) {
  const args = ["--device", serial, "test", "--test-output-dir", join(out, "maestro", flow)];
  for (const [k, v] of Object.entries(env)) args.push("-e", `${k}=${v}`);
  args.push(join(".maestro", "walk", `${flow}.yaml`));
  return new Promise((resolve, reject) => {
    const child = spawn("maestro", args, { stdio: ["ignore", "pipe", "pipe"] });
    let log = "";
    const take = (chunk) => {
      log += chunk;
      process.stdout.write(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    const timer = setTimeout(() => child.kill("SIGKILL"), budgetMs + 60_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      mkdirSync(join(out, "maestro"), { recursive: true });
      writeFileSync(join(out, "maestro", `${flow}.txt`), log);
      if (code === 0) return resolve();
      const line = log
        .split("\n")
        .filter((l) => /FAILED|Assertion|not found/i.test(l))
        .pop();
      reject(new Error(`Ben's phone: ${line?.trim() ?? flow} (exit ${code})`));
    });
  });
}

test("Ben joins Ada's album from her invite link on the release build", async ({
  page: a,
  browser,
}) => {
  if (!serial || !out) {
    throw new Error(
      "Run through `JUSTUS_WALK=1 bash scripts/maestro-e2e.sh` (it boots the emulator and installs the release APK)",
    );
  }
  mkdirSync(out, { recursive: true });
  let link = "";
  let summerLink = "";
  const stopWatch = { ada: noop, cy: noop };
  let cyPage;
  let recorder;
  try {
    await step(1, async () => {
      await skipIntro([a]);
      await setName(a, ADA);
      await createAlbum(a, ALBUM, PHOTO, 7, noisePng(64, 64));
    });
    await step(2, async () => {
      link = await copyInviteLink(a);
    });
    await step(3, () => ben("3-open-link", { LINK: link, OPEN }, 60_000));
    recorder = recordApkNetwork({
      adb,
      serial,
      app: APP,
    });
    await step(4, () =>
      ben(
        "4-open-in-justus",
        {
          OPEN,
          NAME: BEN,
          SKIP: exact(words("welcome.skip")),
          YOUR_NAME: exact(words("welcome.your_name")),
          ASK_TITLE: exact(words("invite.ask_to_join_unnamed")),
        },
        120_000,
      ),
    );
    await step(5, () =>
      ben(
        "5-ask",
        {
          ASK: exact(words("invite.ask_to_join_2")),
          DONE: startsWith("invite.waiting_for_to_let_you_in"),
        },
        60_000,
      ),
    );
    await step(6, async () => {
      // Ada is on the album's page, so the request is listed there (no toast).
      await expect(a.getByText(words("album.wants_to_join", { folderName: ALBUM }))).toBeVisible({
        timeout: 120_000,
      });
      await ben(
        "6-holds-nothing",
        {
          DONE: startsWith("invite.waiting_for_to_let_you_in"),
          TILE: exact(words("gallery.view", { name: PHOTO })),
        },
        30_000,
      );
      // Copied after the screen check, so a key that arrives a few seconds after the ask is caught too.
      const code = new URLSearchParams(new URL(link).hash.slice(1)).get("i");
      const secrets = [...(await albumSecrets(a)), { label: "invite code", hex: code }];
      const found = await onBensPhone(secrets);
      const leaks = found.filter((f) => !f.startsWith("invite code: "));
      if (leaks.length > 0) {
        throw new Error(`Ben's phone, not let in yet, holds: ${placesOf(leaks)}`);
      }
      // The invite code, which Ben does hold, shows the search sees his storage.
      if (found.length === 0)
        throw new Error("The search of Ben's phone missed the invite code it holds");
      await a
        .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
        .click();
      await a.screenshot({ path: join(out, "ada-6-accepted.png") });
    });
    await step(7, () =>
      ben("7-sees-photo", { TILE: exact(words("gallery.view", { name: PHOTO })) }, 120_000),
    );
    await step(8, async () => {
      await ben("8-opens-photo", { TILE: exact(words("gallery.view", { name: PHOTO })) }, 60_000);
      const secrets = await albumSecrets(a);
      // The phone stores the photo a moment after it shows: copy again until both are there.
      await expect
        .poll(
          async () => {
            const found = await onBensPhone(secrets);
            return [...new Set(found.map((f) => f.split(": ")[0]))].sort();
          },
          {
            message: "Ben's phone does not hold both the album key and a photo",
            timeout: 60_000,
            intervals: [5_000],
          },
        )
        .toEqual(["album key", "photo"]);
    });
    await step(9, async () => {
      try {
        await a.getByRole("link", { name: words("album.see_photos_in_this_album") }).click();
        await expect(a).toHaveURL(/\/albums\/[^/]+$/, { timeout: 20_000 });
        await a
          .getByRole("button", { name: words("gallery.view", { name: PHOTO }), exact: true })
          .click();
        // 120 s: Ben's phone reports it holds the photo; the wait ends when the text matches.
        await expect(a.locator(".justus-holders-text")).toHaveText(
          words("holders.on_and_your_phone", { names: `${BEN}'s` }),
          { timeout: 120_000 },
        );
      } catch (error) {
        // What Ada shows, and her backend's log: whether it read Ben's holder report (its stdout is not kept).
        const text = await a.locator(".justus-holders-text").allInnerTexts();
        const logs = await a
          .context()
          .request.get(new URL("/__logs?format=text", a.url()).href)
          .then((response) => response.text())
          .catch((e) => String(e));
        writeFileSync(
          join(out, "ada-9-holders.json"),
          JSON.stringify({ holdersText: text }, undefined, 2),
        );
        writeFileSync(join(out, "ada-9-logs.txt"), logs);
        throw error;
      } finally {
        await a.screenshot({ path: join(out, "ada-9-holders.png") });
      }
    });
    let resumeAda = () => {};
    await step(10, async () => {
      resumeAda = await pausePhone({ port: Number(new URL(a.url()).port) });
      await ben(
        "10-ada-off",
        {
          CLOSE: exact(words("lightbox.close")),
          MEMBERS: exact(words("gallery.invite_members")),
          EVERYONE: exact(words("album.everyone_in_the_album_sees")),
          PHOTOS_TAB: exact(words("app.photos")),
          ROW_ONCE,
        },
        150_000,
      );
    });
    await step(11, async () => {
      resumeAda();
      await ben(
        "11-ada-back",
        {
          CONNECTED_NOW: exact(CONNECTED_NOW),
        },
        120_000,
      );
    });
    await step(12, () =>
      ben(
        "12-leave-sheet",
        {
          TILE: exact(words("gallery.view", { name: PHOTO })),
          MEMBERS: exact(words("gallery.invite_members")),
          MORE: exact(words("album.more_options")),
          LEAVE_ITEM: exact(words("album.leave_album")),
          LEAVE_TITLE: exact(LEAVE_TITLE),
          LEAVE_DETAIL: exact(LEAVE_DETAIL),
        },
        60_000,
      ),
    );
    await step(13, async () => {
      await closePhoto(a);
      const opened = (await albumSecrets(a)).map((s, i) => ({ ...s, label: `held ${i}` }));
      await a.getByRole("link", { name: words("gallery.invite_members") }).click();
      const benRow = a.locator("[data-member-key]", { hasText: BEN });
      // 60 s: Ada's row for Ben has a presence line only while his phone is not connected.
      await expect(benRow.locator("[data-member-presence]")).toHaveCount(0, { timeout: 60_000 });
      await benRow.getByRole("button", { name: words("album.remove_name", { name: BEN }) }).click();
      await a
        .locator("wa-dialog[open]")
        .getByRole("button", { name: words("album.remove_2"), exact: true })
        .click();
      // 60 s: the removal is recorded on Ada's phone; the toast lasts about 6 s.
      await expect(a.locator(".justus-toast")).toContainText(
        words("album.no_longer_in_phone_on", { name: BEN, album: ALBUM }),
        { timeout: 60_000 },
      );
      await a.getByRole("link", { name: words("album.see_photos_in_this_album") }).click();
      await a.setInputFiles("input[type=file]", {
        name: AFTER,
        mimeType: "image/png",
        buffer: noisePng(64, 64),
      });
      await expect(a.getByRole("button", { name: `View ${AFTER}` }).locator("img")).toBeAttached({
        timeout: 20_000,
      });
      const addedAt = Date.now();
      /** A removed Ben's app fetches no picture: the picture bytes alone are not enough, so the file name and the album's key after the Remove are searched too. */
      const heldBefore = opened.map((s) => s.bytes).filter(Boolean);
      let later = [];
      // 30 s: the new photo's file on Ada's phone can come a moment after its tile.
      await expect
        .poll(
          async () => {
            const now = await albumSecrets(a);
            later = now.filter(
              (s) => !heldBefore.some((b) => b.equals(s.bytes ?? Buffer.alloc(0))),
            );
            return later.length;
          },
          { message: "Ada's phone keeps no file of the later photo", timeout: 30_000 },
        )
        .toBeGreaterThan(1);
      later = later.map((s) => ({
        ...s,
        label: s.label === "album key" ? "album key after the Remove" : "later photo",
      }));
      later.push({ label: "later photo's name", bytes: Buffer.from(AFTER) });
      /** 120 s: a connection still listed 40 s after the photo exists was alive after it; only Ben's phone knows this album, so any identified connection is his. */
      await expect
        .poll(
          async () =>
            (await adaState(a)).connections.some(
              (c) => c.identityKey && Date.now() - Math.max(c.openedAt, addedAt) >= HELD_MS,
            ),
          {
            message: `Ben's phone was not connected to Ada's for ${HELD_SECONDS} s after she added the photo`,
            timeout: 120_000,
            intervals: [2_000],
          },
        )
        .toBe(true);
      const found = await onBensPhone([...opened, ...later]);
      const leaks = found.filter((f) => !f.startsWith("held "));
      if (leaks.length > 0) throw new Error(`Ben's phone, removed, holds: ${placesOf(leaks)}`);
      for (const { label } of opened) {
        if (!found.some((f) => f.startsWith(`${label}: `))) {
          throw new Error("The search of Ben's phone missed what he held before the Remove");
        }
      }
    });
    await step(14, async () => {
      stopWatch.ada = watchAnnounced(a);
      await createAlbum(a, SUMMER, SUMMER_PHOTO, 7, noisePng(64, 64));
      summerLink = await copyInviteLink(a);
      // Ben never opens this photo: only the handover may put it on his phone.
      await ben(
        "14-summer-ask",
        {
          KEEP: exact(words("confirm.keep")),
          LINK: summerLink,
          OPEN,
          ASK: exact(words("invite.ask_to_join_2")),
          DONE: startsWith("invite.waiting_for_to_let_you_in"),
        },
        150_000,
      );
      await expect(a.getByText(words("album.wants_to_join", { folderName: SUMMER }))).toBeVisible({
        timeout: 120_000,
      });
      await a
        .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
        .click();
    });
    await step(15, async () => {
      await a.goto("/sharing");
      await a.getByRole("link", { name: `Invite & members of ${SUMMER}` }).click();
      const id = new URL(a.url()).pathname.split("/").pop();
      const row = a.getByRole("listitem").filter({ hasText: BEN });
      await expect(row.getByText(words("member.role_collaborator"))).toBeVisible({
        timeout: 60_000,
      });
      await row
        .getByRole("button", {
          name: words("album.hand_over_to", { album: SUMMER, name: BEN }),
          exact: true,
        })
        .click();
      await expect(
        a.getByRole("dialog", {
          name: words("album.hand_over_title", { album: SUMMER, name: BEN }),
        }),
      ).toBeVisible();
      await a.getByRole("button", { name: words("album.hand_over_confirm"), exact: true }).click();
      await expect
        .poll(async () => (await adaState(a)).folders.some((f) => f.id === id), {
          message: `Summer did not leave Ada's phone within 90 s`,
          timeout: 90_000,
          intervals: [500],
        })
        .toBe(false);
      /** Her paused phone cannot answer /__state, so the reads stop here. A read error fails this step, not a later cleanup. */
      expect(await stopWatch.ada(), "Ada's announced address could not be read").toBeUndefined();
      // From here only Ben's phone holds Summer's photo; Ada's phone stays off until Cy has the photo.
      resumeAda = await pausePhone({ port: Number(new URL(a.url()).port) });
    });
    await step(16, async () => {
      cyPage = await browser.newPage({ baseURL: "http://127.0.0.1:8090" });
      await skipIntro([cyPage]);
      await setName(cyPage, "Cy");
      await askToJoin(cyPage, summerLink, SUMMER);
      stopWatch.cy = watchAnnounced(cyPage);
      // Cy's three words are read here and never printed.
      const threeWords = cyPage
        .getByRole("dialog", { name: pattern("invite.waiting_for_to_let_you_in") })
        .getByText(/^[a-z]+ [a-z]+ [a-z]+$/);
      await expect(threeWords).toHaveCount(1, { timeout: 20_000 });
      const cyWords = (await threeWords.textContent()).trim();
      // Maestro's tree may fold Cy's card into one text: match the words anywhere in it.
      const wordsOnCard = `.*${exact(cyWords)}.*`;
      await ben(
        "16-accept-cy",
        {
          JOIN_LINE: exact(words("gallery.name_wants_to_join", { name: "Cy" })),
          WORDS: wordsOnCard,
          // The button's text carries its meaning line too: match the label anywhere in it.
          ACCEPT: `.*${exact(words("album.accept_as_collaborator"))}.*`,
        },
        150_000,
      );
      await expect(cyPage).toHaveURL(/\/albums\/[^/]+$/, { timeout: 120_000 });
    });
    await step(17, async () => {
      await cyPage
        .getByRole("button", { name: words("gallery.view", { name: SUMMER_PHOTO }), exact: true })
        .click({ timeout: 60_000 });
      // Ada's phone is off: the photo comes from Ben's phone alone.
      await expect(
        cyPage.getByText(words("holders.on_and_your_phone", { names: `${BEN}'s` }), {
          exact: true,
        }),
        "Cy's phone did not get Ada's photo in full from Ben's phone within 120 s, with Ada's phone off",
      ).toBeVisible({ timeout: 120_000 });
      resumeAda();
    });
    await step(18, async () => {
      const seen = await recorder.stop();
      if (seen.error) throw new Error(`Ben's app could not be recorded: ${seen.error}`);
      const boundA = await boundAddresses(a);
      const boundCy = await boundAddresses(cyPage);
      const ports = [...boundA, ...boundCy].map((addr) => Number(addr.split(":").pop()));
      expect(await stopWatch.cy(), "Cy's announced address could not be read").toBeUndefined();
      await noteAnnounced(a, cyPage);
      /**
       * Both phones run on the runner behind its one public address. scripts/e2e-server.mjs:25-93 starts exactly
       * two worklets there, Cy's on 8090 and Ada's on 8091; any other worklet would announce the same host.
       */
      const worklets = workletsOnRunner();
      expect(worklets, `The runner runs ${worklets} worklets, not Ada's and Cy's two`).toBe(2);
      const announcedHosts = [...announcedHostsSeen].join(", ");
      expect(
        announcedHostsSeen.size,
        `Ada's and Cy's phones announced hosts ${announcedHosts}, not one`,
      ).toBe(1);
      const hosts = [
        "10.0.2.2",
        ...Object.values(networkInterfaces()).flatMap((list) => list.map((i) => i.address)),
      ];
      const report = apkAddressReport({
        trace: seen.trace,
        ada: {
          hosts: new Set(hosts),
          ports: new Set(ports),
          addresses: announcedSeen,
          announcedHosts: announcedHostsSeen,
        },
      });
      // Diagnostics for a failing row: every announced pair read, and each phone's bound addresses.
      const announced = [...announcedSeen];
      announced.sort();
      const facts = [
        listed({ label: "announced", values: announced }),
        listed({ label: "Ada bound", values: boundA }),
        listed({ label: "Cy bound", values: boundCy }),
        listed({ label: "Ada stream", values: report.adaAddresses }),
      ].join("; ");
      if (report.outside.length > 0) {
        writeFileSync(join(out, "apk-trace.txt"), `${facts}\n${seen.trace}`);
        report.outside.push(facts);
        throw new Error(report.outside.join("; "));
      }
      const addresses = report.adaAddresses.join(", ");
      STEPS.at(-1).name =
        `Ben's APK sent only to Ada's and Cy's public host, at ${addresses} (${report.adaStream} stream packets) and ${report.dhtNodes} DHT nodes. Outside: none`;
    });
  } finally {
    const watchErrors = [await stopWatch.ada(), await stopWatch.cy()].filter(Boolean);
    resumeAll();
    if (recorder) {
      const seen = await recorder.stop();
      const facts = traceFacts(seen.trace);
      record = seen.error
        ? `Ben's app could not be recorded: ${seen.error}`
        : `Ben's app (pid ${seen.pid}) recorded: ${facts.lines} lines, ${facts.binds} binds, ${facts.dhtMessages} DHT messages, ${facts.streamPackets} stream packets.`;
    }
    for (const error of watchErrors) {
      record = `${record}\nA phone's announced address could not be read: ${String(error)}`;
    }
    const text = summary();
    writeFileSync(join(out, "walk-summary.md"), text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  }
});
