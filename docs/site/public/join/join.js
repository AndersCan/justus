// @ts-check
// Reads the invite, friend, computer or new-phone link after the "#". apps/web/src/utils/invite-link.ts, friend-link.ts and computer-link.ts
// build it and scripts/join-page.test.ts pins the two together: change one, change the other.
// ACCEPT_LINE is pinned to en.json join_page.* by the same test.

export const ACCEPT_LINE = "{owner} will get your request and has to accept it.";
const FRIEND_HEADING = "{name} wants to be friends";
const COMPUTER_HEADING = "Add {name} to save your albums";
const NEW_PHONE_HEADING = "Get your albums back from {name}";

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
 *   | { state: "showingPageWithoutKey" }} InvitePage */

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
  if (!isKey(secret) || !isKey(computer)) return { state: "showingPageWithoutKey" };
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
    album: album === "" ? "this album" : album,
    owner: name,
  };
}

/**
 * @param {Exclude<InvitePage, { state: "showingPageWithoutKey" }>} page
 * @returns {string}
 */
function headingOf(page) {
  if (page.state === "showingFriendPage") {
    const name = shownName(page.name) || "Someone";
    return FRIEND_HEADING.replace("{name}", () => name);
  }
  if (page.state === "showingComputerPage") {
    const name = shownName(page.name) || "your computer";
    return COMPUTER_HEADING.replace("{name}", () => name);
  }
  if (page.state === "showingNewPhonePage") {
    const name = shownName(page.name) || "your computer";
    return NEW_PHONE_HEADING.replace("{name}", () => name);
  }
  const owner = shownName(page.owner) || "Someone";
  const album = shownName(page.album) || "this album";
  return `${owner} invited you to “${album}”`;
}

/**
 * @param {Document} doc
 * @param {InvitePage} page
 */
export function showInvitePage(doc, page) {
  if (page.state === "showingPageWithoutKey") return;
  const heading = doc.getElementById("heading");
  const open = doc.getElementById("open");
  const after = doc.getElementById("after-open");
  if (!heading || !open || !after) return;
  heading.textContent = headingOf(page);
  open.setAttribute("href", page.target);
  open.hidden = false;
  after.textContent = "Nothing happened? Justus isn't on this phone yet. Get it below.";
  const line = doc.getElementById("accept-line");
  // The other two need no request: the app asks, and that is all.
  if (line && page.state === "showingInvitePage") {
    const name = shownName(page.owner) || "The person who invited you";
    line.textContent = ACCEPT_LINE.replace("{owner}", () => name);
    line.hidden = false;
  }
}

if (typeof document !== "undefined") showInvitePage(document, readInvitePage(location.hash));
