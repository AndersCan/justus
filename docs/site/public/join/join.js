// @ts-check
// Reads the invite, friend, computer or new-phone link after the "#". apps/web/src/utils/invite-link.ts, friend-link.ts and computer-link.ts
// build it and scripts/join-page.test.ts pins the two together: change one, change the other.
// The words are pinned to en.json join_page.* by the same test.

const ALBUM_HEADING = "{owner} invited you to “{album}”";
const UNNAMED_ALBUM_HEADING = "{owner} invited you to an album";
const FRIEND_HEADING = "{name} wants to be friends";
const COMPUTER_HEADING = "Save your albums on {name}";
const COMPUTER_LINE = "If you lose your phone, you can get back the albums {name} has saved.";
const NEW_PHONE_HEADING = "Get your albums back from {name}";
const BROKEN_HEADING = "This link is incomplete";
const BROKEN_LINE = "Ask the person who sent it to send it again.";
const BROKEN_COMPUTER_LINE = "Show a new code on your computer.";
const ON_COMPUTER_LINE = "Open this link on your phone.";

/** What a computer or phone is called until its person names it, as apps/backend/src/devices/computer-name.ts has it. */
const UNNAMED_COMPUTERS = new Map([
  ["", "your computer"],
  ["Computer", "your computer"],
  ["Mac", "your Mac"],
  ["Windows PC", "your Windows PC"],
  ["Linux computer", "your Linux computer"],
  ["Phone", "your phone"],
  ["iPhone", "your iPhone"],
  ["Android phone", "your Android phone"],
]);

/** The longest name the app reads from a link. */
const MAX_NAME = 80;
/** Characters nobody sees, some of which turn the text around them. */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cs}]/u;
/** Hidden too, but they hold an emoji or a Persian word together. */
const JOINERS = "\u200c\u200d";

/**
 * A name as the page shows it: anybody can write a link, so it is cut and holds nothing hidden.
 * @param {string} name
 * @returns {string}
 */
function shownName(name) {
  const visible = Array.from(name.replace(/\s+/gu, " ")).filter((character) => {
    return JOINERS.includes(character) || !HIDDEN.test(character);
  });
  return visible.slice(0, MAX_NAME).join("").trim();
}

const HEX64 = /^[0-9a-f]{64}$/i;

/**
 * @param {string | null} value
 * @returns {value is string}
 */
function isKey(value) {
  return value !== null && HEX64.test(value);
}

/** @typedef {{ state: "showingInvitePage", target: string, album: string, owner: string }
 *   | { state: "showingFriendPage", target: string, name: string }
 *   | { state: "showingComputerPage", target: string, name: string }
 *   | { state: "showingNewPhonePage", target: string, name: string }
 *   | { state: "showingPageWithoutKey", isOwnComputer?: true }} InvitePage */

/** @typedef {{ purpose: "c" | "b" }} ComputerOptions */

/** @typedef {{ readonly code: string | null, readonly owner: string | null, end: string | null, protocol?: string | null, album: string, name: string }} Fields */

/**
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function hex(bytes) {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * Base64url without padding; undefined when it does not decode.
 * @param {string} run
 * @returns {Uint8Array | undefined}
 */
function base64UrlBytes(run) {
  if (run.length % 4 === 1) return undefined;
  const padded = run
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(run.length / 4) * 4, "=");
  try {
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return undefined;
  }
}

/**
 * The packed form, after "#": version 1, 32-byte code, 32-byte owner key, u32 end (0: never),
 * album, one 0x00, sender name. Same layout as apps/web/src/utils/invite-link.ts.
 * @param {string} fragment
 * @returns {Fields | undefined}
 */
function fieldsFromPacked(fragment) {
  const bytes = base64UrlBytes(/^[A-Za-z0-9_-]+/.exec(fragment)?.[0] ?? "");
  if (!bytes) return undefined;
  const isWholeVersionOne = bytes.length >= 69 && bytes[0] === 1;
  if (!isWholeVersionOne) return undefined;
  const end = new DataView(bytes.buffer).getUint32(65);
  const names = bytes.subarray(69);
  const nul = names.indexOf(0);
  // Bad UTF-8 decodes to U+FFFD rather than rejecting the invite.
  const decoder = new TextDecoder();
  return {
    code: hex(bytes.subarray(1, 33)),
    owner: hex(bytes.subarray(33, 65)),
    end: end === 0 ? null : String(end),
    album: decoder.decode(nul === -1 ? names : names.subarray(0, nul)),
    name: nul === -1 ? "" : decoder.decode(names.subarray(nul + 1)),
  };
}

/**
 * A friend link: `f` is its secret, `o` the fingerprint of who made it, `a` their name.
 * @param {URLSearchParams} params
 * @returns {InvitePage}
 */
function friendPage(params) {
  const secret = params.get("f");
  const owner = params.get("o");
  if (!isKey(secret) || !isKey(owner)) return { state: "showingPageWithoutKey" };
  const name = (params.get("a") ?? "").trim();
  const target = new URLSearchParams({ f: secret, o: owner, a: name });
  return { state: "showingFriendPage", target: `justus://join?${target}`, name };
}

/**
 * The link of a computer, or the one it shows for a new phone: `c` (`b` for a new phone) is the code, `m` the fingerprint of the
 * computer, `n` its name.
 * @param {URLSearchParams} params
 * @param {ComputerOptions} options
 * @returns {InvitePage}
 */
function computerPage(params, options) {
  const secret = params.get(options.purpose);
  const computer = params.get("m");
  if (!isKey(secret) || !isKey(computer)) {
    return { state: "showingPageWithoutKey", isOwnComputer: true };
  }
  const name = (params.get("n") ?? "").trim();
  const fields = new URLSearchParams({ [options.purpose]: secret, m: computer, n: name });
  const target = `justus://join?${fields}`;
  if (options.purpose === "b") return { state: "showingNewPhonePage", target, name };
  return { state: "showingComputerPage", target, name };
}

/**
 * @param {string} hash location.hash, with or without "#"
 * @returns {InvitePage}
 */
export function readInvitePage(hash) {
  const fragment = hash.replace(/^#/, "");
  const params = new URLSearchParams(fragment);
  if (params.has("f")) return friendPage(params);
  if (params.has("c")) return computerPage(params, { purpose: "c" });
  if (params.has("b")) return computerPage(params, { purpose: "b" });
  /** @type {Fields | undefined} */
  const fields = params.has("i")
    ? {
        code: params.get("i"),
        owner: params.get("o"),
        end: params.get("e"),
        protocol: params.get("v"),
        album: params.get("n") ?? "",
        name: params.get("a") ?? "",
      }
    : fieldsFromPacked(fragment);
  const keyed = fields !== undefined && isKey(fields.code) && isKey(fields.owner);
  if (!keyed) {
    return { state: "showingPageWithoutKey" };
  }
  const album = fields.album.trim();
  const name = fields.name.trim();
  // The button keeps the justus:// target: installed apps read only that form.
  const target = new URLSearchParams({
    i: fields.code,
    o: fields.owner,
    ...(fields.end === null ? {} : { e: fields.end }),
    ...(fields.protocol ? { v: fields.protocol } : {}),
    n: album,
    a: name,
  });
  return {
    state: "showingInvitePage",
    target: `justus://join?${target}`,
    album,
    owner: name,
  };
}

/** @typedef {"iphone" | "android" | "computer" | "unknown"} Device */

/**
 * What the page is open on. An iPad says it is a Mac, but only the iPad has a touch screen.
 * @param {{ userAgent: string, maxTouchPoints: number }} browser
 * @returns {Device}
 */
export function deviceOf(browser) {
  const hasTouch = browser.maxTouchPoints > 0;
  if (/iPhone|iPad|iPod/.test(browser.userAgent)) return "iphone";
  if (/Macintosh/.test(browser.userAgent) && hasTouch) return "iphone";
  if (/Android|CrOS/.test(browser.userAgent)) return "android";
  return hasTouch ? "unknown" : "computer";
}

/** @typedef {{ link: "album" | "friend" | "computer" | "newPhone" | "broken", lead: string, title: string, line: string }} Words
 * `lead` stands small above `title`; together they are the heading. */

/**
 * @param {string} name
 * @returns {string}
 */
function computerName(name) {
  const shown = shownName(name);
  return UNNAMED_COMPUTERS.get(shown) ?? shown;
}

/**
 * @param {InvitePage} page
 * @returns {Words}
 */
function wordsOf(page) {
  if (page.state === "showingPageWithoutKey") {
    const line = page.isOwnComputer ? BROKEN_COMPUTER_LINE : BROKEN_LINE;
    return { link: "broken", lead: "", title: BROKEN_HEADING, line };
  }
  if (page.state === "showingFriendPage") {
    const title = FRIEND_HEADING.replace("{name}", () => shownName(page.name) || "Someone");
    return { link: "friend", lead: "", title, line: "" };
  }
  if (page.state === "showingComputerPage") {
    const name = computerName(page.name);
    const title = COMPUTER_HEADING.replace("{name}", () => name);
    const line = COMPUTER_LINE.replace("{name}", () => name);
    return { link: "computer", lead: "", title, line };
  }
  if (page.state === "showingNewPhonePage") {
    const title = NEW_PHONE_HEADING.replace("{name}", () => computerName(page.name));
    return { link: "newPhone", lead: "", title, line: "" };
  }
  const owner = shownName(page.owner);
  const album = shownName(page.album);
  const heading = album === "" ? UNNAMED_ALBUM_HEADING : ALBUM_HEADING;
  const albumAt = heading.indexOf(album === "" ? "an album" : "“");
  return {
    link: "album",
    lead: heading.slice(0, albumAt).replace("{owner}", () => owner || "Someone"),
    title: heading.slice(albumAt).replace("{album}", () => album),
    line: "",
  };
}

/**
 * @typedef {object} ShowInvitePageOptions
 * @property {InvitePage} page
 * @property {Device} device
 */

/** A longer title than this is set smaller, so the button stays on the first screen. */
const LONG_TITLE = 40;

/** Most who get a link of a person never had Justus: they get it first, and open the link second. */
const ORDER_FOR_NEW = ["heading", "about", "next", "get-heading", "stores", "come-back", "open"];
/** Whoever has a computer in Justus has the app too. */
const ORDER_FOR_OWN = ["heading", "about", "open", "next", "get-heading", "stores", "come-back"];

/**
 * Fills the page for its link and the device it is open on. Sets every part each time: a second link opened in the
 * same tab changes only what is after the "#", so the page of the first link is still there.
 * @param {Document} doc
 * @param {ShowInvitePageOptions} options
 */
export function showInvitePage(doc, options) {
  const { page, device } = options;
  /**
   * @param {string} id
   * @returns {HTMLElement}
   */
  function part(id) {
    return /** @type {HTMLElement} */ (doc.getElementById(id));
  }
  const words = wordsOf(page);
  const target = page.state === "showingPageWithoutKey" ? undefined : page.target;
  const canOpen = target !== undefined && device !== "computer";
  const line = target !== undefined && device === "computer" ? ON_COMPUTER_LINE : words.line;
  const isFromPerson = words.link === "album" || words.link === "friend";
  part("lead").textContent = words.lead;
  part("title").textContent = words.title;
  part("title").classList.toggle("long", words.title.length > LONG_TITLE);
  part("about").hidden = !isFromPerson;
  part("next").textContent = line;
  part("next").hidden = line === "";
  if (target === undefined) part("open").removeAttribute("href");
  else part("open").setAttribute("href", target);
  part("open").hidden = !canOpen;
  part("get-heading").hidden = !canOpen || isFromPerson;
  part("stores").hidden = !canOpen;
  part("app-store").hidden = device === "android";
  part("google-play").hidden = device === "iphone";
  part("come-back").hidden = !canOpen;
  part("words").replaceChildren(...(isFromPerson ? ORDER_FOR_NEW : ORDER_FOR_OWN).map(part));
  part("words").classList.toggle("isNew", isFromPerson);
  part("page").dataset.step = isFromPerson ? "get" : "open";
  part("page").dataset.link = words.link;
}

function showCurrentLink() {
  showInvitePage(document, {
    page: readInvitePage(location.hash),
    device: deviceOf(navigator),
  });
}

/** Whoever went to the store comes back for the second step, so that one is the filled button now. */
function showOpenAsNextStep() {
  /** @type {HTMLElement} */ (document.getElementById("page")).dataset.step = "open";
}

function main() {
  // The test reads links without a browser.
  if (typeof document === "undefined") return;
  showCurrentLink();
  // A second link in the same tab loads nothing: only the part after the "#" changes.
  addEventListener("hashchange", showCurrentLink);
  // The stores are the only web links here, in the first step and in the footer.
  for (const store of document.querySelectorAll('a[href^="https:"]')) {
    store.addEventListener("click", showOpenAsNextStep);
  }
}

main();
