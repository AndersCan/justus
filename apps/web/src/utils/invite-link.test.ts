import { describe, expect, test } from "vite-plus/test";
import {
  albumShown,
  buildInviteLink,
  inviteLinkFromAddress,
  linkNamedOtherAlbum,
  ownerShown,
  parseInviteLink,
} from "./invite-link";

const A = "a".repeat(64);
const B = "b".repeat(64);

describe("the https invite link", () => {
  const hints = { album: "Lisbon & co #1", ownerName: "Nils" };
  const invite = { code: A, owner: B, expiresAt: 5000 };

  test("is built on the page address with the invite after the #", () => {
    expect(buildInviteLink({ ...invite, ...hints })).toMatch(
      /^https:\/\/anderscan\.github\.io\/justus\/join\/#i=a{64}&o=b{64}&e=5&n=/,
    );
  });

  test("reads back to the same invite", () => {
    expect(parseInviteLink(buildInviteLink({ ...invite, ...hints }))).toEqual({
      kind: "invite",
      invite: { ...invite, linkAlbum: hints.album },
    });
  });

  test("is found inside a message", () => {
    const link = buildInviteLink({ ...hints, code: A, owner: B });
    expect(parseInviteLink(`Join! ${link} thanks`)).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, linkAlbum: hints.album },
    });
  });

  test("still reads the justus:// form", () => {
    expect(parseInviteLink(`justus://join?i=${A}&o=${B}&n=Lisbon`).kind).toBe("invite");
  });

  test("without a # is garbled", () => {
    expect(parseInviteLink("https://anderscan.github.io/justus/join/")).toEqual({
      kind: "garbled",
    });
  });

  test("reads the page address without a trailing slash", () => {
    expect(parseInviteLink(`https://anderscan.github.io/justus/join#i=${A}&o=${B}`).kind).toBe(
      "invite",
    );
  });

  test("reads the page address in upper case", () => {
    expect(parseInviteLink(`HTTPS://AndersCan.GitHub.io/justus/join/#i=${A}&o=${B}`).kind).toBe(
      "invite",
    );
  });

  test("on another site is garbled", () => {
    expect(parseInviteLink(`https://evil.example/justus/join/#i=${A}&o=${B}`)).toEqual({
      kind: "garbled",
    });
  });

  test("a web address /join?… becomes the https link", () => {
    expect(inviteLinkFromAddress("/join", `?i=${A}&o=${B}`)).toBe(
      buildInviteLink({ code: A, owner: B, album: "", ownerName: "" }),
    );
  });
});

describe("parseInviteLink", () => {
  test("finds the link inside a message", () => {
    expect(parseInviteLink(`Join! justus://join?i=${A}&o=${B}&n=Lisbon&a=Nils thanks`)).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, linkAlbum: "Lisbon" },
    });
  });

  test("keeps the album name the link carried, trimmed, and never the owner name", () => {
    expect(parseInviteLink(`justus://join?i=${A}&o=${B}&e=1&n=%20Holiday%20&a=Mallory`)).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, expiresAt: 1000, linkAlbum: "Holiday" },
    });
  });

  test("a link with no album name, or a blank one, has no linkAlbum", () => {
    expect(parseInviteLink(`justus://join?i=${A}&o=${B}&a=Mallory`)).toEqual({
      kind: "invite",
      invite: { code: A, owner: B },
    });
    expect(parseInviteLink(`justus://join?i=${A}&o=${B}&n=%20%20&a=`)).toEqual({
      kind: "invite",
      invite: { code: A, owner: B },
    });
  });

  test("lowercases the code and owner", () => {
    const parsed = parseInviteLink(`justus://join?i=${A.toUpperCase()}&o=${B.toUpperCase()}`);
    expect(parsed).toEqual({
      kind: "invite",
      invite: { code: A, owner: B },
    });
  });

  test.each([
    ["empty", ""],
    ["no link", "hello"],
    ["old-style link with a short key", "justus://join/abc"],
    ["bare key", A],
    ["short code", `justus://join?i=abc&o=${B}`],
    ["missing owner", `justus://join?i=${A}`],
    ["missing code", `justus://join?o=${B}`],
    ["non-hex owner", `justus://join?i=${A}&o=${"z".repeat(64)}`],
    ["long code", `justus://join?i=${A}a&o=${B}`],
  ])("%s is garbled", (_name, text) => {
    expect(parseInviteLink(text)).toEqual({ kind: "garbled" });
  });
});

describe("parseInviteLink old links", () => {
  test("carries no name, even when the link has one", () => {
    expect(parseInviteLink(`justus://join/${A}?n=Lisbon&a=Nils`)).toEqual({ kind: "old" });
  });

  test("reads one with no hint", () => {
    expect(parseInviteLink(`justus://join/${A}`)).toEqual({ kind: "old" });
  });

  test("finds it inside a message", () => {
    expect(parseInviteLink(`Join! justus://join/${A}?a=Nils thanks`)).toEqual({ kind: "old" });
  });

  test("a key longer than 64 hex is garbled", () => {
    expect(parseInviteLink(`justus://join/${A}a`)).toEqual({ kind: "garbled" });
  });
});

describe("buildInviteLink", () => {
  test("round-trips the end time in whole seconds", () => {
    const invite = { code: A, owner: B, expiresAt: 1_700_000_123_000 };
    const hints = { album: "Lisbon", ownerName: "Nils" };
    expect(parseInviteLink(buildInviteLink({ ...invite, ...hints }))).toEqual({
      kind: "invite",
      invite: { ...invite, linkAlbum: "Lisbon" },
    });
    expect(buildInviteLink({ ...invite, ...hints, expiresAt: 1_700_000_123_999 })).toContain(
      "e=1700000123&",
    );
  });

  test("a link without e never expires", () => {
    const link = buildInviteLink({ code: A, owner: B, album: "Lisbon", ownerName: "Nils" });
    expect(link).not.toContain("e=");
    const parsed = parseInviteLink(link);
    if (parsed.kind !== "invite") throw new Error("expected invite");
    expect(parsed.invite.expiresAt).toBeUndefined();
  });

  test("e=1 is one second after the epoch", () => {
    const parsed = parseInviteLink(`justus://join?i=${A}&o=${B}&e=1`);
    if (parsed.kind !== "invite") throw new Error("expected invite");
    expect(parsed.invite.expiresAt).toBe(1000);
  });

  test.each(["", "abc", "0", "-5", "1.5", "1e3", "1234567890123"])("garbled e=%s", (e) => {
    expect(parseInviteLink(`justus://join?i=${A}&o=${B}&e=${e}`)).toEqual({ kind: "garbled" });
  });

  test("writes awkward names for the browser page and the app reads the album name back", () => {
    const invite = { code: A, owner: B };
    const link = buildInviteLink({ ...invite, album: "Spain & 2026 = fun?", ownerName: "Zoë #1" });
    expect(link).toContain("n=Spain+%26+2026+%3D+fun%3F&a=Zo%C3%AB+%231");
    expect(parseInviteLink(link)).toEqual({
      kind: "invite",
      invite: { ...invite, linkAlbum: "Spain & 2026 = fun?" },
    });
  });
});

describe("the peer protocol in a link", () => {
  const invite = { code: A, owner: B, album: "Garden", ownerName: "Tom" };

  test("goes into the link and comes back out", () => {
    expect(parseInviteLink(buildInviteLink({ ...invite, protocol: 8 }))).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, linkAlbum: "Garden", protocol: 8 },
    });
  });

  test.each(["", "0", "-1", "7.5", "abc", "1000"])(
    "v=%s is left out, and the link still works",
    (v) => {
      expect(parseInviteLink(`justus://join?i=${A}&o=${B}&v=${v}`)).toEqual({
        kind: "invite",
        invite: { code: A, owner: B },
      });
    },
  );
});

describe("inviteLinkFromAddress", () => {
  const code = "a".repeat(64);
  const owner = "b".repeat(64);
  const search = `?i=${code}&o=${owner}&n=Garden&a=Tom`;
  const link = buildInviteLink({ code, owner, album: "Garden", ownerName: "" });

  test("reads /join?... as the link a phone app hands over, with the album's name and not the inviter's", () => {
    expect(inviteLinkFromAddress("/join", search)).toBe(link);
  });
  test("ignores case and a trailing slash in the path", () => {
    expect(inviteLinkFromAddress("/JOIN/", search)).toBe(link);
  });
  test("lowercases the keys and keeps the expiry", () => {
    const e = `?i=${code.toUpperCase()}&o=${owner}&e=1800000000`;
    expect(inviteLinkFromAddress("/join", e)).toContain(`i=${code}`);
    expect(inviteLinkFromAddress("/join", e)).toContain("e=1800000000");
  });
  test("is undefined for another path, or an address with no invite in it", () => {
    expect(inviteLinkFromAddress("/welcome", search)).toBeUndefined();
    expect(inviteLinkFromAddress("/join", "")).toBeUndefined();
    expect(inviteLinkFromAddress("/join", "?from=chat")).toBeUndefined();
  });
  test.each([`?i=${code}`, "?i=abc", `?i=${code}&o=bb`])(
    "hands over an invite that was cut off, so that the person is told: %s",
    (cut) => {
      expect(parseInviteLink(inviteLinkFromAddress("/join", cut) ?? "")).toEqual({
        kind: "garbled",
      });
      expect(inviteLinkFromAddress("/join", cut)).toBeDefined();
    },
  );
});

describe("linkNamedOtherAlbum", () => {
  test.each([
    ["Grandma's photos", "Party", true],
    ["Party", "Party", false],
    [" party ", "PARTY", false],
    ["Party", " party ", false],
    [undefined, "Party", false],
    ["", "Party", false],
    ["   ", "Party", false],
    ["Party", "", false],
  ] as const)("link %j against heard %j differs: %s", (link, heard, differs) => {
    expect(linkNamedOtherAlbum(link, heard)).toBe(differs);
  });
});

describe("albumShown", () => {
  test("the Admin's name wins over the link's", () => {
    expect(albumShown("Lisbon", { linkAlbum: "Old name" })).toBe("Lisbon");
    expect(albumShown("Lisbon", { linkAlbum: undefined })).toBe("Lisbon");
  });
  test("falls back to the link's name when the Admin's is not known", () => {
    expect(albumShown("", { linkAlbum: "Lisbon trip" })).toBe("Lisbon trip");
  });
  test("cleans and caps the link's name", () => {
    expect(albumShown("", { linkAlbum: "  Lisbon \n   trip  " })).toBe("Lisbon trip");
    const shown = albumShown("", { linkAlbum: "x".repeat(200) });
    expect(Array.from(shown)).toHaveLength(80);
  });
  test("is empty when neither name is known", () => {
    expect(albumShown("", { linkAlbum: undefined })).toBe("");
    expect(albumShown("", { linkAlbum: "   " })).toBe("");
  });
});

describe("ownerShown", () => {
  test.each([
    ["Ada", "mid", "Ada"],
    ["ada", "start", "ada"],
    ["", "mid", "the person who invited you"],
    ["  ", "start", "The person who invited you"],
    ["the Admin", "start", "The person who invited you"],
    ["the Admin", "mid", "the person who invited you"],
  ] as const)("%j at %s reads %j", (name, at, shown) => {
    expect(ownerShown(name, at)).toBe(shown);
  });

  test("a web address round-trips to the invite and the album's name, never the inviter's", () => {
    const link = inviteLinkFromAddress("/join", `?i=${A}&o=${B}&n=Holiday&a=Mallory`);
    expect(parseInviteLink(link ?? "")).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, linkAlbum: "Holiday" },
    });
  });
});

const PAGE = "https://anderscan.github.io/justus/join/#";
const FIXED = `${PAGE}Aaqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqu7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7txP7MAR2FyZGVuAFRvbQ`;

interface PackOptions {
  end?: number;
  version?: number;
  /** Keeps only this many bytes, for a link cut short. */
  cut?: number;
}

/** A packed link, built here because the app only reads this form. */
function packLink(names: string | Uint8Array = "", options: PackOptions = {}): string {
  const endBytes = Buffer.alloc(4);
  endBytes.writeUInt32BE(options.end ?? 0);
  const nameBytes = typeof names === "string" ? Buffer.from(names) : names;
  const bytes = Buffer.concat([
    Buffer.from([options.version ?? 1]),
    Buffer.alloc(32, 0xaa),
    Buffer.alloc(32, 0xbb),
    endBytes,
    nameBytes,
  ]);
  return PAGE + bytes.subarray(0, options.cut ?? bytes.length).toString("base64url");
}

describe("the packed invite link", () => {
  test("reads the fixed link", () => {
    expect(parseInviteLink(FIXED)).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, expiresAt: 1_900_000_000_000, linkAlbum: "Garden" },
    });
  });

  test("with end 0 has no expiry", () => {
    expect(parseInviteLink(packLink("Garden\0Tom"))).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, linkAlbum: "Garden" },
    });
  });

  test("reads an album with non-ASCII and symbols", () => {
    expect(parseInviteLink(packLink("Ünï & #1 🌴\0Åse"))).toEqual({
      kind: "invite",
      invite: { code: A, owner: B, linkAlbum: "Ünï & #1 🌴" },
    });
  });

  test("with both names empty or missing has no album", () => {
    const invite = { kind: "invite", invite: { code: A, owner: B } };
    expect(parseInviteLink(packLink("\0"))).toEqual(invite);
    expect(parseInviteLink(packLink(""))).toEqual(invite);
  });

  test("is found before a full stop, a bracket and more text", () => {
    expect(parseInviteLink(`See ${FIXED}.) and more text`)).toEqual(parseInviteLink(FIXED));
  });

  test("cut inside the owner key is garbled", () => {
    expect(parseInviteLink(packLink("Garden\0Tom", { cut: 60 }))).toEqual({ kind: "garbled" });
  });

  test("cut inside the names is still the same invite", () => {
    expect(parseInviteLink(packLink("Garden\0Tom", { cut: 72 }))).toMatchObject({
      kind: "invite",
      invite: { code: A, owner: B },
    });
  });

  test("version 2 and random words are garbled, without a throw", () => {
    expect(parseInviteLink(packLink("Garden\0Tom", { version: 2 }))).toEqual({ kind: "garbled" });
    expect(() => parseInviteLink(`${PAGE}hello-world`)).not.toThrow();
    expect(parseInviteLink(`${PAGE}hello-world`)).toEqual({ kind: "garbled" });
    expect(parseInviteLink("hello-world")).toEqual({ kind: "garbled" });
  });

  test("names that are not valid UTF-8 are still an invite", () => {
    expect(parseInviteLink(packLink(Uint8Array.from([0xff, 0xfe, 0x00, 0x41])))).toMatchObject({
      kind: "invite",
      invite: { code: A, owner: B },
    });
  });
});
