// @ts-check
// Reads the invite link after the "#". apps/web/src/utils/invite-link.ts builds it and
// scripts/join-page.test.ts pins the two together: change one, change the other.
// ACCEPT_LINE is pinned to en.json join_page.* by the same test.

export const ACCEPT_LINE = "{owner} will get your request and has to accept it.";

const HEX64 = /^[0-9a-f]{64}$/i;

/**
 * @param {string | null} value
 * @returns {value is string}
 */
function isKey(value) {
  return value !== null && HEX64.test(value);
}

/** @typedef {{ state: "showingInvitePage", target: string, album: string, owner: string }
 *   | { state: "showingPageWithoutKey" }} InvitePage */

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
 * @param {string} hash location.hash, with or without "#"
 * @returns {InvitePage}
 */
export function readInvitePage(hash) {
  const fragment = hash.replace(/^#/, "");
  const params = new URLSearchParams(fragment);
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
 * @param {Document} doc
 * @param {InvitePage} page
 */
export function showInvitePage(doc, page) {
  if (page.state !== "showingInvitePage") return;
  const heading = doc.getElementById("heading");
  const open = doc.getElementById("open");
  const after = doc.getElementById("after-open");
  if (!heading || !open || !after) return;
  heading.textContent =
    page.owner === ""
      ? `Someone invited you to “${page.album}”`
      : `${page.owner} invited you to “${page.album}”`;
  open.setAttribute("href", page.target);
  open.hidden = false;
  after.textContent = "Nothing happened? Justus isn't on this phone yet. Get it below.";
  const line = doc.getElementById("accept-line");
  if (line) {
    const name = page.owner === "" ? "The person who invited you" : page.owner;
    line.textContent = ACCEPT_LINE.replace("{owner}", () => name);
    line.hidden = false;
  }
}

if (typeof document !== "undefined") showInvitePage(document, readInvitePage(location.hash));
