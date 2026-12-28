// The invite page on the site: reads the link right, loads nothing from other sites, connects nowhere.
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vite-plus/test";
import { PEER_PROTOCOL } from "../apps/backend/src/versions.ts";
import {
  buildInviteLink,
  OWN_PROTOCOL,
  parseInviteLink,
} from "../apps/web/src/utils/invite-link.ts";
import type { JoinInvite, LinkHints } from "../apps/web/src/utils/invite-link.ts";
import { buildComputerLink, buildNewPhoneLink } from "../packages/core/src/computers/link.ts";
import { parseComputerLink, parseNewPhoneLink } from "../apps/web/src/utils/computer-link.ts";
import { buildFriendLink, parseFriendLink } from "../apps/web/src/utils/friend-link.ts";
import { APP_STORE_URL, PLAY_STORE_URL } from "../apps/web/src/utils/store-link.ts";
// @ts-expect-error plain JS page module
import { readInvitePage, showInvitePage } from "../docs/site/public/join/join.js";

const publicDir = join(import.meta.dirname, "../docs/site/public");
const A = "a".repeat(64);
const B = "b".repeat(64);
const ORIGIN = "https://anderscan.github.io/justus/";

describe("readInvitePage", () => {
  it("reads a valid link", () => {
    const page = readInvitePage(`#i=${A}&o=${B}&n=Garden&a=Tom`);
    expect(page).toEqual({
      state: "showingInvitePage",
      target: `justus://join?i=${A}&o=${B}&n=Garden&a=Tom`,
      album: "Garden",
      owner: "Tom",
    });
  });
  it("shows the page without a key when there is no #", () => {
    expect(readInvitePage("")).toEqual({ state: "showingPageWithoutKey" });
  });
  it("shows the page without a key when the code is not hex", () => {
    expect(readInvitePage(`#i=javascript:alert(1)&o=${B}`)).toEqual({
      state: "showingPageWithoutKey",
    });
  });
});

describe("readInvitePage, each field", () => {
  it("refuses an owner that is not hex", () => {
    expect(readInvitePage(`#i=${A}&o=zz`)).toEqual({ state: "showingPageWithoutKey" });
  });
  it("names an album with no name", () => {
    expect(readInvitePage(`#i=${A}&o=${B}`).album).toBe("this album");
  });
});

interface PackOptions {
  end?: number;
  version?: number;
  /** Keeps only this many bytes, for a link cut short. */
  cut?: number;
}

/** A packed link, built here because nothing sends this form yet. */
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
  const packed = bytes.subarray(0, options.cut ?? bytes.length).toString("base64url");
  return `${ORIGIN}join/#${packed}`;
}

function hashOf(link: string): string {
  return link.slice(link.indexOf("#"));
}

describe("readInvitePage, packed links", () => {
  it("reads the fixed link", () => {
    expect(
      readInvitePage(
        "#Aaqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqu7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7u7txP7MAR2FyZGVuAFRvbQ",
      ),
    ).toEqual({
      state: "showingInvitePage",
      target: `justus://join?i=${A}&o=${B}&e=1900000000&n=Garden&a=Tom`,
      album: "Garden",
      owner: "Tom",
    });
  });
  it("sets no e in the target when the end is 0", () => {
    expect(readInvitePage(hashOf(packLink("Garden\0Tom"))).target).toBe(
      `justus://join?i=${A}&o=${B}&n=Garden&a=Tom`,
    );
  });
  it("takes a full stop after the link", () => {
    expect(readInvitePage(`${hashOf(packLink("Garden\0Tom"))}.`).album).toBe("Garden");
  });
  it("shows the page without a key when cut inside the owner key", () => {
    expect(readInvitePage(hashOf(packLink("Garden\0Tom", { cut: 60 })))).toEqual({
      state: "showingPageWithoutKey",
    });
  });
  it("still reads the invite when cut inside the names", () => {
    expect(readInvitePage(hashOf(packLink("Garden\0Tom", { cut: 72 })))).toMatchObject({
      state: "showingInvitePage",
      target: expect.stringContaining(`i=${A}&o=${B}`),
    });
  });
  it("shows the page without a key for version 2 and random words, without a throw", () => {
    expect(readInvitePage(hashOf(packLink("Garden\0Tom", { version: 2 })))).toEqual({
      state: "showingPageWithoutKey",
    });
    expect(() => readInvitePage("#hello-world")).not.toThrow();
    expect(readInvitePage("#hello-world")).toEqual({ state: "showingPageWithoutKey" });
  });
  it("still reads an invite whose names are not valid UTF-8", () => {
    expect(
      readInvitePage(hashOf(packLink(Uint8Array.from([0xff, 0xfe, 0x00, 0x41])))),
    ).toMatchObject({
      state: "showingInvitePage",
      target: expect.stringContaining(`i=${A}&o=${B}`),
    });
  });
  it("names the album when both names are empty or missing", () => {
    expect(readInvitePage(hashOf(packLink("\0"))).album).toBe("this album");
    expect(readInvitePage(hashOf(packLink(""))).album).toBe("this album");
  });
  it("gives the app the same invite as the packed link", () => {
    const link = packLink("Garden\0Tom", { end: 1_900_000_000 });
    const { target } = readInvitePage(hashOf(link)) as { target: string };
    expect(parseInviteLink(target)).toEqual(parseInviteLink(link));
  });
  it("reads a built link and a packed link of the same invite alike", () => {
    const invite = {
      code: A,
      owner: B,
      expiresAt: 1_900_000_000_000,
      album: "Garden",
      ownerName: "Tom",
    };
    expect(parseInviteLink(buildInviteLink(invite))).toEqual(
      parseInviteLink(packLink("Garden\0Tom", { end: 1_900_000_000 })),
    );
  });
});

it("the app writes the peer protocol it speaks into its links", () => {
  expect(OWN_PROTOCOL).toBe(PEER_PROTOCOL);
});

describe("page and app read the same link", () => {
  const invites: (JoinInvite & LinkHints)[] = [
    { code: A, owner: B, album: "Garden", ownerName: "Tom" },
    {
      code: A,
      owner: B,
      album: "Trip & #1 + more",
      ownerName: "Åse",
      expiresAt: 1_900_000_000_000,
    },
    { code: A, owner: B, album: "Newer", ownerName: "Tom", protocol: OWN_PROTOCOL + 1 },
    { code: A, owner: B, album: "Ünï cødé 🌴", ownerName: "" },
    { code: A, owner: B, album: "  Garden  ", ownerName: " Tom " },
  ];
  for (const inv of invites) {
    it(`agrees on ${inv.album}`, () => {
      const link = buildInviteLink(inv);
      const page = readInvitePage(link.split(/[?#]/)[1]);
      expect(page.state).toBe("showingInvitePage");
      const parsed = parseInviteLink(link);
      expect(parseInviteLink(page.target)).toEqual(parsed);
      if (parsed.kind !== "invite") throw new Error("not an invite");
      expect(page.album).toBe(inv.album.trim() || "this album");
      expect(page.owner).toBe(inv.ownerName.trim());
    });
  }
});

describe("a friend link", () => {
  const names = ["Tom", "Åse & co", ""];
  it.each(names)("is read alike by the page and the app, from “%s”", (name) => {
    const link = { secret: A, owner: B, name };
    const page = readInvitePage(hashOf(buildFriendLink(link)));
    expect(page).toMatchObject({ state: "showingFriendPage", name });
    expect(parseFriendLink(page.target)).toEqual(link);
  });
  it("shows the page without a key when it is damaged", () => {
    expect(readInvitePage(`#f=zz&o=${B}&a=Tom`)).toEqual({ state: "showingPageWithoutKey" });
  });
});

describe("the link of a computer", () => {
  it.each(["Home Mac", "Åse & co", ""])("is read alike by the page and the app: “%s”", (name) => {
    const code = { secret: A, computer: B, name };
    const page = readInvitePage(hashOf(buildComputerLink(code)));
    expect(page).toMatchObject({ state: "showingComputerPage", name });
    expect(parseComputerLink(page.target)).toEqual(code);
  });
  it("shows the page without a key when it is damaged", () => {
    expect(readInvitePage(`#c=zz&m=${B}&n=Mac`)).toEqual({ state: "showingPageWithoutKey" });
  });
});

describe("the new-phone link of a computer", () => {
  it.each(["Home Mac", "Åse & co", ""])("is read alike by the page and the app: “%s”", (name) => {
    const code = { secret: A, computer: B, name };
    const page = readInvitePage(hashOf(buildNewPhoneLink(code)));
    expect(page).toMatchObject({ state: "showingNewPhonePage", name });
    expect(parseNewPhoneLink(page.target)).toEqual(code);
  });
  it("shows the page without a key when it is damaged", () => {
    expect(readInvitePage(`#b=zz&m=${B}&n=Mac`)).toEqual({ state: "showingPageWithoutKey" });
  });
  it("is not the link of a computer, and the other way round", () => {
    const newPhone = readInvitePage(
      hashOf(buildNewPhoneLink({ secret: A, computer: B, name: "Mac" })),
    );
    const computer = readInvitePage(
      hashOf(buildComputerLink({ secret: A, computer: B, name: "Mac" })),
    );
    expect(parseComputerLink(newPhone.target)).toBeUndefined();
    expect(parseNewPhoneLink(computer.target)).toBeUndefined();
  });
});

describe("a name in a link", () => {
  const TRICK = `Call +47 000 \u202Eevil\u0007\n${"x".repeat(3000)}`;

  /** The words on the page for the link, without a browser. */
  function wordsOn(fields: Record<string, string>): { heading: string; line: string } {
    const ids = ["heading", "open", "after-open", "accept-line"];
    const parts = new Map(ids.map((id) => [id, { textContent: "", setAttribute() {} }]));
    const page = readInvitePage(`#${new URLSearchParams(fields).toString()}`);
    showInvitePage({ getElementById: (id: string) => parts.get(id) }, page);
    const [heading = "", line = ""] = ["heading", "accept-line"].map((id) => {
      return parts.get(id)?.textContent;
    });
    return { heading, line };
  }

  const tricks: Record<string, string>[] = [
    { f: A, o: B, a: TRICK },
    { c: A, m: B, n: TRICK },
    { b: A, m: B, n: TRICK },
    { i: A, o: B, n: TRICK, a: TRICK },
  ];
  it.each(tricks)("is cut and shown without hidden characters: %o", (fields) => {
    const { heading, line } = wordsOn(fields);
    expect(heading).toContain("Call +47 000 evil xxx");
    // Two names of 80 and the sentence around them.
    expect(heading.length).toBeLessThan(200);
    expect(line.length).toBeLessThan(200);
    expect(heading + line).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  it("keeps an emoji that is made of several, and a name of 80 emoji whole", () => {
    expect(wordsOn({ f: A, o: B, a: "👨‍👩‍👧 Tom" }).heading).toBe("👨‍👩‍👧 Tom wants to be friends");
    const long = "🌴".repeat(80);
    expect(wordsOn({ f: A, o: B, a: `${long}🌴` }).heading).toBe(`${long} wants to be friends`);
  });
});

describe("invite page in a browser", () => {
  // The first Chromium launch of the run is cold (binary load while other test files use the cores);
  // it took over 5 s on CI while later launches took about 1 s. Pay it here, bounded at 30 s.
  beforeAll(async () => {
    const browser = await chromium.launch();
    await browser.close();
  }, 30_000);

  async function open(hash: string) {
    const browser = await chromium.launch();
    const page = await browser.newPage();
    const requests: { url: string; headers: string }[] = [];
    const violations: string[] = [];
    await page.exposeFunction("recordViolation", (v: string) => violations.push(v));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) =>
        (window as any).recordViolation(e.violatedDirective),
      );
    });
    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });
    await page.route("**/*", async (route) => {
      const request = route.request();
      requests.push({ url: request.url(), headers: JSON.stringify(request.headers()) });
      if (!request.url().startsWith(ORIGIN)) return route.abort();
      const path = new URL(request.url()).pathname.replace(/^\/justus\//, "");
      const file = join(publicDir, path.endsWith("/") ? `${path}index.html` : path);
      const type = file.endsWith(".js") ? "text/javascript" : "text/html";
      try {
        return await route.fulfill({ body: readFileSync(file), contentType: type });
      } catch {
        return route.fulfill({ status: 404, body: "" });
      }
    });
    await page.goto(`${ORIGIN}join/#${hash}`);
    await page.waitForLoadState("networkidle");
    return { browser, page, requests, violations, dialogs };
  }

  it("shows the album, both sections, and connects nowhere", async () => {
    const { browser, page, requests, violations } = await open(
      `i=${A}&o=${B}&e=${Math.floor(Date.now() / 1000) + 600}&n=Garden&a=Tom`,
    );
    try {
      await expect(page.locator("#heading").textContent()).resolves.toBe(
        "Tom invited you to “Garden”",
      );
      const button = page.getByRole("link", { name: "Open in Justus" });
      expect(await button.isVisible()).toBe(true);
      expect(await button.getAttribute("href")).toMatch(
        new RegExp(`^justus://join\\?i=${A}&o=${B}&e=\\d+&n=Garden&a=Tom$`),
      );
      expect(await page.getByRole("heading", { name: "Get Justus" }).isVisible()).toBe(true);
      expect(await page.locator("#after-open").textContent()).toBe(
        "Nothing happened? Justus isn't on this phone yet. Get it below.",
      );
      const play = page.getByRole("link", { name: "Google Play" });
      expect(await play.getAttribute("href")).toBe(PLAY_STORE_URL);
      const appStore = page.getByRole("link", { name: "App Store" });
      expect(await appStore.getAttribute("href")).toBe(APP_STORE_URL);
      expect(await page.getByRole("listitem").last().textContent()).toBe(
        "Open the link again and tap Open in Justus.",
      );
      expect(await page.locator("#open + #accept-line").count()).toBe(1);
      expect(await page.locator("#accept-line").isVisible()).toBe(true);
      expect(await page.locator("#accept-line").textContent()).toBe(
        "Tom will get your request and has to accept it.",
      );
      expect(requests.map((r) => r.url).sort()).toEqual([
        `${ORIGIN}join/`,
        `${ORIGIN}join/join.js`,
      ]);
      for (const r of requests) {
        expect(r.url).not.toContain(A);
        expect(r.headers).not.toContain(A);
      }
      expect(violations).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  it("says who wants to be friends, and hands the link to the app", async () => {
    const { browser, page } = await open(`f=${A}&o=${B}&a=Tom`);
    try {
      expect(await page.locator("#heading").textContent()).toBe("Tom wants to be friends");
      expect(await page.locator("#open").getAttribute("href")).toBe(
        `justus://join?f=${A}&o=${B}&a=Tom`,
      );
      expect(await page.locator("#accept-line").isVisible()).toBe(false);
    } finally {
      await browser.close();
    }
  });

  it("says whose albums come back, and hands the new-phone link to the app", async () => {
    const { browser, page } = await open(`b=${A}&m=${B}&n=Mac`);
    try {
      expect(await page.locator("#heading").textContent()).toBe("Get your albums back from Mac");
      expect(await page.locator("#open").getAttribute("href")).toBe(
        `justus://join?b=${A}&m=${B}&n=Mac`,
      );
    } finally {
      await browser.close();
    }
  });

  it("names no computer when it has no name", async () => {
    const { browser, page } = await open(`b=${A}&m=${B}&n=`);
    try {
      expect(await page.locator("#heading").textContent()).toBe(
        "Get your albums back from your computer",
      );
    } finally {
      await browser.close();
    }
  });

  it("writes names as text only", async () => {
    const { browser, page, dialogs } = await open(
      `i=${A}&o=${B}&n=${encodeURIComponent("<img src=x onerror=alert(1)>")}&a=${encodeURIComponent("<img src=x onerror=alert(1)>")}`,
    );
    try {
      expect(await page.locator("#heading").textContent()).toContain(
        "<img src=x onerror=alert(1)>",
      );
      expect(await page.locator("#heading img").count()).toBe(0);
      expect(await page.locator("#accept-line").textContent()).toMatch(
        /^<img src=x onerror=alert\(1\)> will get/,
      );
      expect(await page.locator("#accept-line img").count()).toBe(0);
      expect(dialogs).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  it("wraps a long name inside the accept line", async () => {
    const { browser, page } = await open(`i=${A}&o=${B}&n=Garden&a=${"Bartholomew".repeat(8)}`);
    try {
      await page.setViewportSize({ width: 390, height: 844 });
      const sizes = await page.evaluate(() => {
        const line = document.getElementById("accept-line")!;
        return {
          line: line.scrollWidth <= line.clientWidth,
          page: document.documentElement.scrollWidth <= window.innerWidth,
        };
      });
      expect(sizes).toEqual({ line: true, page: true });
    } finally {
      await browser.close();
    }
  });

  it("hides the button when the key is missing", async () => {
    const { browser, page } = await open(`i=javascript:alert(1)&o=${B}`);
    try {
      expect(await page.locator("#open").isVisible()).toBe(false);
      expect(await page.locator("#open").getAttribute("href")).toBeNull();
      expect(await page.locator("#after-open").textContent()).toContain("missing a part");
      expect(await page.locator("#accept-line").isVisible()).toBe(false);
      expect(await page.locator("#accept-line").textContent()).toBe("");
    } finally {
      await browser.close();
    }
  });
});

describe("invite page without a name", () => {
  it("says Someone and the person who invited you", async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.route("**/*", (route) => {
        const path = new URL(route.request().url()).pathname.replace(/^\/justus\//, "");
        const file = join(publicDir, path.endsWith("/") ? `${path}index.html` : path);
        return route.fulfill({
          body: readFileSync(file),
          contentType: file.endsWith(".js") ? "text/javascript" : "text/html",
        });
      });
      await page.goto(`${ORIGIN}join/#i=${A}&o=${B}&n=Garden&a=`);
      await expect(page.locator("#heading").textContent()).resolves.toBe(
        "Someone invited you to “Garden”",
      );
      expect(await page.locator("#accept-line").textContent()).toBe(
        "The person who invited you will get your request and has to accept it.",
      );
      await page.goto(`${ORIGIN}join/#i=${A}&o=${B}&n=Garden&a=${encodeURIComponent("$&")}`);
      await page.reload();
      expect(await page.locator("#accept-line").textContent()).toBe(
        "$& will get your request and has to accept it.",
      );
    } finally {
      await browser.close();
    }
  });
});

describe("join page words", () => {
  const en: Record<string, { text: string; status: string }> = JSON.parse(
    readFileSync(join(import.meta.dirname, "../apps/web/src/copy/en.json"), "utf8"),
  );
  const source = readFileSync(join(publicDir, "join/join.js"), "utf8");
  const ids = Object.keys(en).filter((id) => id.startsWith("join_page."));
  it("has at least one entry", () => {
    expect(ids.length).toBeGreaterThan(0);
  });
  for (const id of ids) {
    it(`keeps ${id} equal in join.js`, () => {
      expect(["draft", "approved"]).toContain(en[id].status);
      expect(
        source.includes(JSON.stringify(en[id].text)),
        `join.js must hold the exact text of en.json ${id}; change both`,
      ).toBe(true);
    });
  }
});

describe("index.html", () => {
  const html = readFileSync(join(publicDir, "join/index.html"), "utf8");
  it("pins a CSP that allows only its own script", () => {
    expect(html).toContain(
      `content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'none'; base-uri 'none'; form-action 'none'"`,
    );
  });
  it("points at no other site than the two stores", () => {
    const links = [...html.matchAll(/(?:src|href)="((?:https?:)?\/\/[^"]*)"/g)].map((m) => m[1]);
    expect(links).toEqual([PLAY_STORE_URL, APP_STORE_URL]);
  });
});
