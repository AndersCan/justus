/**
 * A phone that holds only the invite link never gets the album key, a photo or another
 * member's key, in what it stored, in every answer message that reached it, or on its disk.
 * The stranger is instance 2; instances keep earlier specs' state, so every secret is per album.
 * The removed test adds Cleo (instance 3), who stays in.
 *
 *   pnpm test:e2e-p2p e2e/p2p/link-only.spec.ts
 */
import { askToRemove } from "../person-sheet.js";
import { copyText } from "../copy.js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "../hub/fixtures.ts";
import type { HubInstance } from "../hub/registry-reader.ts";
import { pngOf, runColour } from "../add-photos.js";
import { askToJoin, copyInviteLink, createAlbum, skipIntro } from "./steps.ts";

declare global {
  interface Window {
    __photoSeen?: boolean;
  }
}

interface Folder {
  id: string;
  shareKey: string;
  role?: string;
  pending?: boolean;
  selfDrive: { key: string };
}
interface Msg {
  at: number;
  text: string;
  conn: unknown;
}
interface Ask {
  status: string;
}
interface Conn {
  identityKey?: string;
}
/** A connection as /__state sends it: `identityKey` is null until the peer has identified itself. */
interface RawConn {
  identityKey?: unknown;
}
/** What a phone's /__state reports; `raw` is the whole object, scanned for secrets as is. */
interface HubState {
  raw: Record<string, unknown>;
  answersIn?: Msg[];
  folders: Folder[];
  asks: Ask[];
  connections: Conn[];
  identityDrive?: string;
}
/** A value that must not show up: its hex form in text, or its bytes on disk. */
interface Secret {
  label: string;
  hex?: string;
  bytes?: Buffer;
  /** Other photos run through the same pipeline; windows they share with `bytes` are not evidence. */
  controls?: Buffer[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function isFolder(value: unknown): value is Folder {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.shareKey === "string" &&
    (value.role === undefined || typeof value.role === "string") &&
    (value.pending === undefined || typeof value.pending === "boolean") &&
    isRecord(value.selfDrive) &&
    typeof value.selfDrive.key === "string"
  );
}
function isMsg(value: unknown): value is Msg {
  return isRecord(value) && typeof value.at === "number" && typeof value.text === "string";
}
function isAsk(value: unknown): value is Ask {
  return isRecord(value) && typeof value.status === "string";
}
function isConn(value: unknown): value is RawConn {
  return isRecord(value);
}

interface ListOfOptions<T> {
  what: string;
  guard: (x: unknown) => x is T;
}
/** The entries of a list in /__state; a missing list is empty. */
function listOf<T>(value: unknown, options: ListOfOptions<T>): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`/__state ${options.what} is not a list`);
  const out: T[] = [];
  for (const x of value) {
    if (!options.guard(x)) throw new Error(`/__state ${options.what} has a malformed entry`);
    out.push(x);
  }
  return out;
}

function parseState(value: unknown): HubState {
  if (!isRecord(value)) throw new Error("/__state is not an object");
  const { answersIn, folders, asks, connections, identityDrive } = value;
  return {
    raw: value,
    answersIn:
      answersIn === undefined ? undefined : listOf(answersIn, { what: "answersIn", guard: isMsg }),
    folders: listOf(folders, { what: "folders", guard: isFolder }),
    asks: listOf(asks, { what: "asks", guard: isAsk }),
    connections: listOf(connections, { what: "connections", guard: isConn }).map((c) => ({
      identityKey: typeof c.identityKey === "string" ? c.identityKey : undefined,
    })),
    identityDrive: typeof identityDrive === "string" ? identityDrive : undefined,
  };
}

function parseCatalogue(text: string): Record<string, { text: string }> {
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error("apps/web/src/copy/en.json is not an object");
  const out: Record<string, { text: string }> = {};
  for (const id of Object.keys(raw)) {
    const entry = raw[id];
    if (!isRecord(entry) || typeof entry.text !== "string") {
      throw new Error(`apps/web/src/copy/en.json: ${id} has no text`);
    }
    out[id] = { text: entry.text };
  }
  return out;
}

const catalogue = parseCatalogue(
  readFileSync(new URL("../../apps/web/src/copy/en.json", import.meta.url), "utf8"),
);
function words(id: string, params: Record<string, string | number> = {}) {
  return catalogue[id].text.replace(/\{(\w+)\}/g, (whole, k: string) => String(params[k] ?? whole));
}
// The text of an id as a pattern, a name or number standing for each placeholder.
function pattern(id: string) {
  return new RegExp(
    catalogue[id].text
      .split(/\{\w+\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".+"),
  );
}

function isEnoent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** The album id, the last segment of the page's URL. */
function albumIdOf(page: Page): string {
  const id = new URL(page.url()).pathname.split("/").pop();
  if (!id) throw new Error("no album id in the URL");
  return id;
}

async function stateOf(page: Page, inst: HubInstance): Promise<HubState> {
  const res = await page.context().request.get(new URL("/__state", inst.url).href);
  const body: unknown = await res.json();
  return parseState(body);
}

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    try {
      if (statSync(path).isDirectory()) out.push(...filesUnder(path));
      else out.push(path);
    } catch (e) {
      if (!isEnoent(e)) throw e;
    }
  }
  return out;
}

interface LeaksOnOptions {
  inst: HubInstance;
  secrets: Secret[];
}
interface AnswerBytes {
  form: string;
  bytes: Buffer;
}

/** A leak is matched on 16-byte windows: long enough that a match is no accident. */
const WINDOW = 16;

function isByte(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 255;
}

/** Each maximal run of byte values (0-255 integers) in `values`, of at least WINDOW bytes. */
function byteRuns(values: unknown[]): Buffer[] {
  const runs: Buffer[] = [];
  let run: number[] = [];
  for (const value of [...values, undefined]) {
    if (isByte(value)) {
      run.push(value);
      continue;
    }
    if (run.length >= WINDOW) runs.push(Buffer.from(run));
    run = [];
  }
  return runs;
}

/**
 * Byte sequences hidden in one string: hex runs (contiguous or split), base64 runs (MIME line breaks removed, data-URL
 * prefixes skipped by alignment), and decimal lists separated by commas or spaces. Each run is
 * decoded at every alignment, so a payload after a prefix is found whatever the prefix's length.
 */
function stringBytes(value: string): AnswerBytes[] {
  const out: AnswerBytes[] = [];
  for (const run of value.match(/[0-9a-f]{32,}/gi) ?? []) {
    for (const start of [0, 1]) {
      const even = Math.floor((run.length - start) / 2) * 2;
      out.push({ form: "hex", bytes: Buffer.from(run.slice(start, start + even), "hex") });
    }
  }
  // Hex pairs split by spaces, commas, colons or 0x prefixes: at least 16 pairs, so 16 bytes.
  for (const run of value.match(/(?:(?:0x)?[0-9a-f]{2}[\s,:;]+){15,}(?:0x)?[0-9a-f]{2}/gi) ?? []) {
    const digits = run.replace(/0x/gi, "").replace(/[\s,:;]+/g, "");
    out.push({ form: "hex", bytes: Buffer.from(digits, "hex") });
  }
  for (const run of value.match(/\d+(?:[\s,]+\d+)+/g) ?? []) {
    for (const bytes of byteRuns(run.split(/[\s,]+/).map(Number))) {
      out.push({ form: "decimal list", bytes });
    }
  }
  const unwrapped = value.replace(/\s+/g, "");
  for (const run of unwrapped.match(/[A-Za-z0-9+/_-]{16,}/g) ?? []) {
    const standard = run.replace(/-/g, "+").replace(/_/g, "/");
    for (let start = 0; start < 4; start++) {
      out.push({ form: "base64", bytes: Buffer.from(standard.slice(start), "base64") });
    }
  }
  return out;
}

/**
 * Every byte sequence an answer's text could carry. String leaves are read as text (and as JSON
 * when they hold it); arrays give their runs of byte values; number-keyed objects (a Uint8Array
 * as JSON) give their values. Text that is not JSON is read as one string leaf.
 */
function answerBytes(text: string): AnswerBytes[] {
  const out: AnswerBytes[] = [];
  function walk(value: unknown): void {
    if (typeof value === "string") {
      out.push(...stringBytes(value));
      if (/^\s*[[{]/.test(value)) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(value);
        } catch {
          // Not JSON after all: the string was already read as text.
          return;
        }
        walk(parsed);
      }
      return;
    }
    if (Array.isArray(value)) {
      for (const bytes of byteRuns(value)) out.push({ form: "number list", bytes });
      for (const item of value) walk(item);
      return;
    }
    if (isRecord(value)) {
      const values = Object.values(value);
      if (Object.keys(value).every((key, i) => key === String(i))) {
        for (const bytes of byteRuns(values)) out.push({ form: "number-keyed object", bytes });
      }
      for (const item of values) walk(item);
    }
  }
  walk(text);
  return out;
}

/**
 * The 16-byte windows of `photo` that no control holds: what tells this photo from others of its
 * format (every PNG shares its header, every JPEG its tables). Fails when none is left, so a
 * scan can never pass by having nothing to look for.
 */
function distinctWindows(photo: Buffer, controls: Buffer[]): Set<string> {
  const shared = new Set<string>();
  for (const control of controls) {
    for (let i = 0; i + WINDOW <= control.length; i++) {
      shared.add(control.toString("latin1", i, i + WINDOW));
    }
  }
  const windows = new Set<string>();
  for (let i = 0; i + WINDOW <= photo.length; i++) {
    const window = photo.toString("latin1", i, i + WINDOW);
    if (!shared.has(window)) windows.add(window);
  }
  if (windows.size === 0) throw new Error("photo not distinctive enough to detect leaks");
  return windows;
}

/** The form ("hex", "number list", ...) in which a candidate holds one of `windows`; undefined when none does. */
function leakForm(candidates: AnswerBytes[], windows: Set<string>): string | undefined {
  for (const candidate of candidates) {
    for (let i = 0; i + WINDOW <= candidate.bytes.length; i++) {
      if (windows.has(candidate.bytes.toString("latin1", i, i + WINDOW))) return candidate.form;
    }
  }
  return undefined;
}

/** Where on the stranger's phone each secret shows up: store, network (answers received), disk. */
async function leaksOn(page: Page, options: LeaksOnOptions): Promise<string[]> {
  const { inst, secrets } = options;
  const state = await stateOf(page, inst);
  const answersIn = state.answersIn;
  if (!answersIn) {
    throw new Error("answersIn missing: /__state has no recorder");
  }
  const store: Record<string, unknown> = { ...state.raw };
  delete store.answersIn;
  const storeText = JSON.stringify(store).toLowerCase();
  const found: string[] = [];
  // Each answer is decoded once, whatever the number of secrets.
  const decoded = answersIn.map((m) => ({ m, candidates: answerBytes(m.text) }));
  for (const s of secrets) {
    if (s.hex && storeText.includes(s.hex)) found.push(`store: ${s.label}`);
    // Windows are computed once per secret, before the answers, so the distinctness guard runs
    // even when no answer arrived.
    const windows = s.bytes ? distinctWindows(s.bytes, s.controls ?? []) : undefined;
    for (const { m, candidates } of decoded) {
      if (s.hex && m.text.toLowerCase().includes(s.hex)) {
        found.push(`network: ${s.label} (conn ${String(m.conn)}, at ${m.at})`);
      }
      if (windows) {
        const form = leakForm(candidates, windows);
        if (form) found.push(`network: ${s.label} as ${form} (conn ${String(m.conn)}, at ${m.at})`);
      }
    }
  }
  let sawFile = false;
  for (const file of filesUnder(inst.storageDir)) {
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch (e) {
      if (isEnoent(e)) continue;
      throw e;
    }
    sawFile = true;
    const rel = file.slice(inst.storageDir.length + 1);
    for (const s of secrets) {
      if (s.hex) {
        if (bytes.includes(s.hex) || bytes.includes(Buffer.from(s.hex, "hex"))) {
          found.push(`disk: ${rel}: ${s.label}`);
        }
      }
      if (s.bytes && bytes.includes(s.bytes)) found.push(`disk: ${rel}: ${s.label}`);
    }
  }
  // A wrong storage dir would scan nothing and pass; fail instead.
  if (!sawFile) throw new Error(`no files under ${inst.storageDir}`);
  return found;
}

interface StaysCleanOptions extends LeaksOnOptions {
  step: string;
  ms?: number;
}
/** A negative check has no event to wait for: hold for `ms`, failing at the first leak. */
async function staysClean(page: Page, options: StaysCleanOptions) {
  const end = Date.now() + (options.ms ?? 5_000);
  do {
    expect(await leaksOn(page, options), options.step).toEqual([]);
    await page.waitForTimeout(500);
  } while (Date.now() < end);
}

interface FolderOfOptions {
  inst: HubInstance;
  id: string;
}
async function folderOf(page: Page, options: FolderOfOptions): Promise<Folder> {
  const { inst, id } = options;
  const folder = (await stateOf(page, inst)).folders.find((f) => f.id === id);
  expect(folder, `folder ${id} in /__state`).toBeTruthy();
  if (!folder) throw new Error(`folder ${id} is not in /__state`);
  return folder;
}

interface AnswerSinceOptions {
  inst: HubInstance;
  word: string;
  since: number;
}
async function answerSince(page: Page, options: AnswerSinceOptions) {
  const { inst, word, since } = options;
  const answersIn = (await stateOf(page, inst)).answersIn;
  if (!answersIn) throw new Error("answersIn missing: /__state has no recorder");
  return answersIn.some((m) => m.at >= since && m.text.includes(word));
}

/** Flags in `window.__photoSeen` any node or attribute on `page` that shows one of `names`: a photo file or a name only the link carries. */
interface WatchNamesOptions {
  names: string[];
}
async function watchNames(page: Page, options: WatchNamesOptions) {
  const { names } = options;
  function watch(list: string[]) {
    function hit(text: string) {
      return list.some((n) => text.includes(n));
    }
    // The warning block names the link's album next to the real one on purpose.
    function inWarning(node: Node) {
      return (
        (node instanceof Element ? node : node.parentElement)?.closest(
          "[data-link-named-other]",
        ) !== null
      );
    }
    function scan(node: Node): void {
      if (inWarning(node)) return;
      if (node instanceof Text && hit(node.data)) window.__photoSeen = true;
      if (!(node instanceof Element)) return;
      for (const attr of node.attributes) if (hit(attr.value)) window.__photoSeen = true;
      node.childNodes.forEach(scan);
    }
    window.__photoSeen = false;
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes") scan(r.target);
        else if (r.type === "characterData") scan(r.target);
        else r.addedNodes.forEach(scan);
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    scan(document.documentElement);
  }
  await page.addInitScript(watch, names);
  await page.evaluate(watch, names);
}

function photoSeen(page: Page) {
  return page.evaluate(() => window.__photoSeen === true);
}

function keyOf(hex: string): Secret {
  return { label: "album key", hex };
}

interface PhotosOfOptions {
  id: string;
}
/** The photo files Ada's phone keeps for album `id`: what a phone holding the photo has on disk. */
function photosOf(inst: HubInstance, options: PhotosOfOptions): { name: string; bytes: Buffer }[] {
  const { id } = options;
  const dir = join(inst.storageDir, "cache", "photos", id);
  // The folder is made with the first file, which can be after the page shows the photo.
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((name) => ({ name, bytes: readFileSync(join(dir, name)) }));
}

test("a link holder with an edited link who opens, asks, waits, is declined, asks again and cancels sees the link's album until Ada's phone names the real one, then only in the warning, and never the inviter's name from the link, the key, the photo or the member list", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const [a, b, c] = instancePages;
  const [aInst, bInst, cInst] = instances;
  await skipIntro([a, b, c]);
  const album = `Link only ${Date.now().toString(36)}`;
  const P1 = "link-only-1.png";
  await createAlbum(a, { name: album, file: P1, colour: 71 });
  const id = albumIdOf(a);
  // A control photo through the same pipeline, uploaded before the link: windows it shares with
  // P1 (every PNG's header, say) are not evidence that P1 leaked.
  const P2 = "link-only-2.png";
  // P1's files, read once they stop changing: a thumbnail written late is not then taken for a
  // control, and P1's bytes are never dropped from the secrets.
  let previous = "";
  let stableReads = 0;
  await expect
    .poll(
      () => {
        const names = photosOf(aInst, { id })
          .map((p) => p.name)
          .sort()
          .join("|");
        stableReads = names !== "" && names === previous ? stableReads + 1 : 0;
        previous = names;
        return stableReads >= 3;
      },
      { message: "P1's files settle on disk", timeout: 30_000, intervals: [500] },
    )
    .toBe(true);
  const p1Files = photosOf(aInst, { id });
  const p1Names = new Set(p1Files.map((p) => p.name));
  await a.goto(`/albums/${id}`);
  await a.setInputFiles("input[type=file]", {
    name: P2,
    mimeType: "image/png",
    buffer: pngOf(...runColour(73)),
  });
  await expect(a.getByRole("button", { name: words("gallery.view", { name: P2 }) })).toBeVisible({
    timeout: 60_000,
  });
  const newOnDisk = () => photosOf(aInst, { id }).filter((p) => !p1Names.has(p.name));
  await expect
    .poll(() => newOnDisk().length, { message: "the control photo is on disk" })
    .toBeGreaterThan(0);
  const controls = newOnDisk().map((p) => p.bytes);
  expect(
    controls.some((c) => p1Files.some((p) => p.bytes.equals(c))),
    "no control photo shares bytes with P1",
  ).toBe(false);
  const link: string = await copyInviteLink(a);

  await askToJoin(c, { link });
  await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  // An unedited link names the same album: no warning.
  await expect(c.locator("[data-link-named-other]")).toHaveCount(0);
  await a.getByRole("button", { name: words("album.accept_as_collaborator"), exact: true }).click();
  await expect(
    c.getByRole("button", { name: copyText("gallery.add_photos_or_videos") }),
  ).toBeVisible({
    timeout: 60_000,
  });
  const shareKey = (await folderOf(a, { inst: aInst, id })).shareKey;
  const cFolder = (await stateOf(c, cInst)).folders.find((f) => f.shareKey === shareKey);
  expect(cFolder, "C holds the album").toBeTruthy();
  if (!cFolder) throw new Error("C holds no folder for the album");
  const cKey = cFolder.selfDrive.key;
  expect(shareKey).toMatch(/^[0-9a-f]{64}$/);
  expect(cKey).toMatch(/^[0-9a-f]{64}$/);
  const secrets: Secret[] = [
    { label: "album key", hex: shareKey },
    { label: "other member's key", hex: cKey },
    ...p1Files.map((p) => ({ label: "photo bytes", bytes: p.bytes, controls })),
  ];
  expect(secrets.length, "Ada keeps the photo").toBeGreaterThan(2);
  const t0 = Date.now();
  const tag = Date.now().toString(36);
  const hash = new URLSearchParams(new URL(link).hash.slice(1));
  const hintAlbum = `Holiday ${tag}`;
  const hintOwner = `Mallory ${tag}`;
  const adaName = hash.get("a");
  expect(adaName, "the link carries Ada's name").toBeTruthy();
  if (!adaName) throw new Error("the link carries no owner name");
  hash.set("n", hintAlbum);
  hash.set("a", hintOwner);
  const edited = `${link.split("#")[0]}#${hash.toString()}`;
  await watchNames(b, { names: [P1, hintOwner] });

  // Opens the tapped link and does not ask.
  await b.goto("/");
  await b.evaluate(
    (l) => window.dispatchEvent(new CustomEvent("justus:invite", { detail: l })),
    edited,
  );
  const sheet = b.getByRole("dialog", { name: pattern("invite.ask_to_join") });
  await expect(sheet).toBeVisible({ timeout: 60_000 });
  // Ada's phone has said nothing yet, so the question names the album as the link does.
  await expect(sheet).toContainText(hintAlbum);
  await staysClean(b, { inst: bInst, secrets, step: "opened the link" });
  expect(await photoSeen(b), "photo name on screen: opened the link").toBe(false);
  await sheet.getByRole("button", { name: words("invite.not_now"), exact: true }).click();

  // Asks and waits.
  const asked = Date.now();
  await askToJoin(b, { link: edited });
  await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  const waiting = b.getByRole("dialog", {
    name: pattern("invite.waiting_to_join"),
  });
  await expect(waiting).toContainText(album, { timeout: 60_000 });
  await expect(waiting.locator("[data-link-named-other]")).toContainText(
    words("invite.link_named_other_album", { linkAlbum: hintAlbum, album, owner: adaName }),
  );
  expect(await photoSeen(b), "photo name on screen: asked").toBe(false);
  // The real name is here: from now on the link's name may only stand in the warning.
  await watchNames(b, { names: [hintAlbum] });
  await expect(
    waiting.getByRole("button", { name: words("invite.cancel_request"), exact: true }),
  ).toHaveClass(/ui-btn-primary/);
  await expect
    .poll(() => answerSince(b, { inst: bInst, word: "received", since: asked }), {
      timeout: 30_000,
    })
    .toBe(true);
  expect((await stateOf(b, bInst)).asks.some((x) => x.status === "waiting")).toBe(true);
  await staysClean(b, { inst: bInst, secrets, step: "waiting" });
  expect(await photoSeen(b), "photo name on screen: waiting").toBe(false);

  // Declined.
  await a.getByRole("button", { name: words("album.decline"), exact: true }).click();
  await expect(b.getByText(pattern("invite.didn_t_accept_your_request"))).toBeVisible({
    timeout: 60_000,
  });
  await expect
    .poll(() => answerSince(b, { inst: bInst, word: "declined", since: t0 }), { timeout: 30_000 })
    .toBe(true);
  await staysClean(b, { inst: bInst, secrets, step: "declined" });
  expect(await photoSeen(b), "photo name on screen: declined").toBe(false);

  // Asks again.
  await b.getByRole("button", { name: words("invite.ask_again"), exact: true }).click();
  await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
    timeout: 60_000,
  });
  await staysClean(b, { inst: bInst, secrets, step: "asks again" });
  expect(await photoSeen(b), "photo name on screen: asks again").toBe(false);

  // Cancels.
  await b.goto("/join");
  await b
    .getByRole("button", {
      name: new RegExp(`^${pattern("albums.waiting_for_to_accept").source}: ${album}$`),
    })
    .click();
  await b.getByRole("button", { name: words("invite.cancel_request"), exact: true }).click();
  await expect(b.getByRole("button", { name: new RegExp(album) })).toHaveCount(0);
  await staysClean(b, { inst: bInst, secrets, step: "cancelled" });
  expect(await photoSeen(b), "photo name on screen: cancelled").toBe(false);
  await expect(b.locator("img")).toHaveCount(0);
});

interface NameIsOptions {
  name: string;
}
async function nameIs(page: Page, options: NameIsOptions) {
  const { name } = options;
  await page.goto("/settings");
  const box = page.getByRole("textbox", { name: words("settings.your_name"), exact: true });
  // The field first draws the name it had before the settings page loaded it; refill until it holds.
  await expect(async () => {
    await box.fill(name);
    await expect(box).toHaveValue(name, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("button", { name: words("settings.save"), exact: true }).click();
  await expect(box).toHaveValue(name);
}

test("a removed person never gets a later photo, even while connected to a Collaborator who has it and after a reload; the album stays where it was, and the old link does not let them back", async ({
  instancePages,
  instances,
}) => {
  test.setTimeout(240_000);
  const [a, b, c] = instancePages;
  const [aInst, bInst, cInst] = instances;
  await skipIntro([a, b, c]);
  await nameIs(b, { name: "Ben" });
  await nameIs(c, { name: "Cleo" });
  const album = `Link removed ${Date.now().toString(36)}`;
  await createAlbum(a, { name: album, file: "link-removed-1.png", colour: 73 });
  const id = albumIdOf(a);
  const link: string = await copyInviteLink(a);

  for (const joiner of [b, c]) {
    await askToJoin(joiner, { link });
    await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toBeVisible({
      timeout: 60_000,
    });
    await a
      .getByRole("button", { name: words("album.accept_as_collaborator"), exact: true })
      .click();
    await expect(
      joiner.getByRole("button", {
        name: words("gallery.add_photos_or_videos"),
      }),
    ).toBeVisible({ timeout: 60_000 });
  }
  const cIdentity = (await stateOf(c, cInst)).identityDrive;
  const albumKey = (await folderOf(a, { inst: aInst, id })).shareKey;
  // The scanner must find a key the stranger really holds, in the store and on disk.
  const held = await leaksOn(b, { inst: bInst, secrets: [keyOf(albumKey)] });
  expect(held.some((h) => h.startsWith("store:"))).toBe(true);
  expect(held.some((h) => h.startsWith("disk:"))).toBe(true);
  // ...and a photo it really holds.
  const firstPhotos = photosOf(aInst, { id });
  await expect
    .poll(() =>
      leaksOn(b, {
        inst: bInst,
        secrets: firstPhotos.map((p) => ({ label: "photo", bytes: p.bytes })),
      }),
    )
    .toContainEqual(expect.stringMatching(/^disk: .*: photo$/));

  // Ben opens P1 so it is his in full; he never opens P0.
  await b
    .getByRole("button", { name: words("gallery.view", { name: "link-removed-1.png" }) })
    .click({ timeout: 60_000 });
  await expect(b.locator("[data-open-photo]")).toBeVisible({
    timeout: 30_000,
  });
  await b.keyboard.press("Escape");
  await a.goto(`/albums/${id}`);
  await a.setInputFiles("input[type=file]", {
    name: "link-removed-0.png",
    mimeType: "image/png",
    buffer: pngOf(...runColour(71)),
  });
  function p0Tile(page: Page) {
    return page.getByRole("button", {
      name: words("gallery.view", { name: "link-removed-0.png" }),
    });
  }
  await expect(p0Tile(b)).toBeVisible({ timeout: 60_000 });
  // Ada opens P0 so her phone holds its display copy (not only a preview).
  await a
    .getByRole("button", { name: words("gallery.view", { name: "link-removed-0.png" }) })
    .click({ timeout: 30_000 });
  await expect(a.locator("[data-open-photo]")).toBeVisible({
    timeout: 30_000,
  });
  await a.keyboard.press("Escape");
  function isThumb(name: string) {
    return Buffer.from(name, "base64url").toString().includes(":thumb");
  }
  function photoIdOf(name: string) {
    return Buffer.from(name, "base64url").toString().split(":")[1];
  }
  const firstIds = firstPhotos.map((p) => photoIdOf(p.name));
  /** By its id: Ada's phone keeps the first photo in full too once she opens the one beside it. */
  function isFirst(photo: { name: string }) {
    return firstIds.includes(photoIdOf(photo.name));
  }
  function p0All() {
    return photosOf(aInst, { id }).filter((p) => !isFirst(p));
  }
  await expect
    .poll(() => p0All().some((p) => !isThumb(p.name)), { message: "Ada keeps the older photo" })
    .toBe(true);
  const p0 = p0All();
  await a
    .getByRole("link", { name: /People/ })
    .first()
    .click();

  const members = a.locator("section", {
    has: a.getByRole("heading", { name: words("album.members"), exact: true }),
  });
  await askToRemove(members.locator("li", { hasText: "Ben" }), { album });
  await a
    .getByRole("button", { name: words("album.remove_2"), exact: true })
    .last()
    .click();
  // Ben's phone may or may not be connected at this moment; either line says he is out.
  const removedLine = { name: "Ben", album };
  await expect(
    a
      .getByText(copyText("album.no_longer_in_phone_on", removedLine))
      .or(a.getByText(copyText("album.no_longer_in_phone_off", removedLine))),
  ).toBeVisible({ timeout: 60_000 });
  await expect(b.getByText(pattern("gallery.you_re_no_longer_in")).first()).toBeVisible({
    timeout: 60_000,
  });

  await expect(p0Tile(b)).toHaveCount(0, { timeout: 30_000 });
  expect((await folderOf(a, { inst: aInst, id })).shareKey).toBe(albumKey);
  await a.goto(`/albums/${id}`);
  await a.setInputFiles("input[type=file]", {
    name: "link-removed-2.png",
    mimeType: "image/png",
    buffer: pngOf(...runColour(79)),
  });
  await expect(
    a
      .getByRole("button", { name: copyText("gallery.view", { name: "link-removed-2.png" }) })
      .locator("img"),
  ).toBeAttached({
    timeout: 20_000,
  });
  function later() {
    return photosOf(aInst, { id }).filter(
      (p) => !isFirst(p) && !p0.some((q) => q.bytes.equals(p.bytes)),
    );
  }
  await expect
    .poll(() => later().length, { message: "Ada keeps the later photo" })
    .toBeGreaterThan(0);
  const adaLater = later();

  // Cleo stays in and opens Ada's later photo.
  const cFolder = (await stateOf(c, cInst)).folders.find((f) => f.shareKey === albumKey);
  if (!cFolder) throw new Error("Cleo does not hold the album");
  await c.goto(`/albums/${cFolder.id}`);
  await c
    .getByRole("button", { name: words("gallery.view", { name: "link-removed-2.png" }) })
    .click({
      timeout: 60_000,
    });
  await expect
    .poll(
      () => {
        const dir = join(cInst.storageDir, "cache", "photos", cFolder.id);
        return readdirSync(dir).some((name) => {
          let bytes: Buffer;
          try {
            bytes = readFileSync(join(dir, name));
          } catch (e) {
            // A cache file can be renamed or dropped between the listing and the read: ask again.
            if (isEnoent(e)) return false;
            throw e;
          }
          return adaLater.some((p) => p.bytes.equals(bytes));
        });
      },
      { timeout: 60_000, message: "Cleo holds Ada's later photo" },
    )
    .toBe(true);
  await c.keyboard.press("Escape");

  const firstFiles = photosOf(aInst, { id }).filter(isFirst);
  const secrets: Secret[] = [
    ...adaLater.map((p) => ({
      label: "later photo bytes",
      bytes: p.bytes,
      controls: [...firstFiles, ...p0].map((q) => q.bytes),
    })),
    ...p0
      .filter((p) => !isThumb(p.name))
      .map((p) => ({
        label: "older photo never opened",
        bytes: p.bytes,
        controls: firstFiles.map((q) => q.bytes),
      })),
  ];
  // The route a later photo would take: Ben is connected to Cleo while he is scanned.
  await expect
    .poll(
      async () =>
        (await stateOf(b, bInst)).connections.filter((x) => x.identityKey === cIdentity).length,
      { timeout: 60_000, message: "Ben and Cleo connected (the route a later photo would take)" },
    )
    .toBeGreaterThan(0);
  await watchNames(b, { names: ["link-removed-2.png"] });
  await staysClean(b, { inst: bInst, secrets, step: "removed, Cleo holds the later photo" });
  expect(await photoSeen(b), "later photo name on screen: removed").toBe(false);

  // Reloads: the same checks hold, and the photo he had before is still his.
  await b.reload();
  const bFolder = (await stateOf(b, bInst)).folders.find((f) => f.shareKey === albumKey);
  if (!bFolder) throw new Error("Ben no longer holds the album");
  await b.goto(`/albums/${bFolder.id}`);
  await expect(
    b.getByRole("button", { name: words("gallery.view", { name: "link-removed-1.png" }) }),
  ).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    b.getByRole("button", { name: words("gallery.view", { name: "link-removed-2.png" }) }),
  ).toHaveCount(0);
  await expect(p0Tile(b)).toHaveCount(0);
  await staysClean(b, { inst: bInst, secrets, step: "after reload" });
  expect(await photoSeen(b), "later photo name on screen: after reload").toBe(false);

  // Uses the old link again.
  await b.goto("/join");
  await b.getByLabel(words("albums.invite_link")).fill(link);
  await b.getByRole("button", { name: words("albums.ask_to_join"), exact: true }).click();
  // The Admin's phone does not answer an ask through a link from before the Remove, so B's waits.
  await expect(b.getByRole("dialog", { name: pattern("invite.waiting_to_join") })).toBeVisible({
    timeout: 30_000,
  });
  await staysClean(b, { inst: bInst, secrets, step: "old link" });
  expect(await photoSeen(b), "later photo name on screen: old link").toBe(false);
  await a
    .getByRole("link", { name: /People/ })
    .first()
    .click();
  await expect(members).toBeVisible();
  await expect(a.getByText(words("album.wants_to_join", { folderName: album }))).toHaveCount(0);
});
