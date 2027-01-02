// The invite page on the site: reads the link right, loads nothing from other sites, connects nowhere.
import { chromium } from "@playwright/test";
import type { Browser, BrowserContext, BrowserContextOptions } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";
import { nameOfDevice } from "../apps/backend/src/devices/computer-name.ts";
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
import { deviceOf, readInvitePage } from "../docs/site/public/join/join.js";

const publicDir = join(import.meta.dirname, "../docs/site/public");
const A = "a".repeat(64);
const B = "b".repeat(64);
const ORIGIN = "https://anderscan.github.io/justus/";
const FUTURE = Math.floor(Date.now() / 1000) + 600;

/** Browsers for a phone, and for a computer without touch, as their own contexts. */
const IPHONE: BrowserContextOptions = {
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
  hasTouch: true,
};
const ANDROID: BrowserContextOptions = {
  userAgent:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36",
  hasTouch: true,
};
const TOUCH_WINDOWS: BrowserContextOptions = {
  userAgent:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  hasTouch: true,
};
const COMPUTER: BrowserContextOptions = {
  userAgent:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
  hasTouch: false,
};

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

function queryOf(fields: Record<string, string>): string {
  return new URLSearchParams(fields).toString();
}

/** One Chromium for the describe that calls it: launched before its tests, closed after them. */
function shareBrowser(): () => Browser {
  let browser: Browser | undefined;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });
  return () => {
    if (!browser) throw new Error("the browser is not up yet");
    return browser;
  };
}

/**
 * Opens the invite page at the hash in its own context, with the given device. The page records
 * the requests it makes, the content-security violations and the dialogs. Contexts close after each test.
 */
function openers(getBrowser: () => Browser) {
  const contexts: BrowserContext[] = [];
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()));
  });
  return open;

  async function open(hash: string, options: BrowserContextOptions = {}) {
    const context = await getBrowser().newContext(options);
    contexts.push(context);
    const page = await context.newPage();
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
    return { page, requests, violations, dialogs };
  }
}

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
  it("gives an album with no name the empty name", () => {
    expect(readInvitePage(`#i=${A}&o=${B}`).album).toBe("");
  });
});

describe("deviceOf", () => {
  it.each([
    {
      device: "an iPhone with touch",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      maxTouchPoints: 5,
      expected: "iphone",
    },
    {
      device: "an iPad, which says it is a Mac, with touch",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      maxTouchPoints: 5,
      expected: "iphone",
    },
    {
      device: "a Mac without touch",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      maxTouchPoints: 0,
      expected: "computer",
    },
    {
      device: "an Android phone with touch",
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8)",
      maxTouchPoints: 5,
      expected: "android",
    },
    {
      device: "a Chromebook (CrOS) without touch",
      userAgent: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)",
      maxTouchPoints: 0,
      expected: "android",
    },
    {
      device: "a Windows PC with touch",
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
      maxTouchPoints: 10,
      expected: "unknown",
    },
    {
      device: "a Linux computer without touch",
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
      maxTouchPoints: 0,
      expected: "computer",
    },
  ])("tells $device", ({ userAgent, maxTouchPoints, expected }) => {
    expect(deviceOf({ userAgent, maxTouchPoints })).toBe(expected);
  });
});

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
  it("gives the album the empty name when both names are empty or missing", () => {
    expect(readInvitePage(hashOf(packLink("\0"))).album).toBe("");
    expect(readInvitePage(hashOf(packLink(""))).album).toBe("");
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
      expect(page.album).toBe(inv.album.trim());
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
  it("shows the page without a key, for the own computer, when it is damaged", () => {
    expect(readInvitePage(`#c=zz&m=${B}&n=Mac`)).toEqual({
      state: "showingPageWithoutKey",
      isOwnComputer: true,
    });
  });
});

describe("the new-phone link of a computer", () => {
  it.each(["Home Mac", "Åse & co", ""])("is read alike by the page and the app: “%s”", (name) => {
    const code = { secret: A, computer: B, name };
    const page = readInvitePage(hashOf(buildNewPhoneLink(code)));
    expect(page).toMatchObject({ state: "showingNewPhonePage", name });
    expect(parseNewPhoneLink(page.target)).toEqual(code);
  });
  it("shows the page without a key, for the own computer, when it is damaged", () => {
    expect(readInvitePage(`#b=zz&m=${B}&n=Mac`)).toEqual({
      state: "showingPageWithoutKey",
      isOwnComputer: true,
    });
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

describe("invite page in a browser", () => {
  const getBrowser = shareBrowser();
  const open = openers(getBrowser);

  const LINKS = [
    ["album", `i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`, "album"],
    ["friend", `f=${A}&o=${B}&a=Tom`, "friend"],
    ["computer", `c=${A}&m=${B}&n=Mac`, "computer"],
    ["newPhone", `b=${A}&m=${B}&n=Mac`, "new-phone"],
    ["broken", `i=javascript:alert(1)&o=${B}`, "broken"],
  ] as const;

  it.each(LINKS.map(([link, hash, scene]) => ({ link, hash, scene })))(
    "a $link link shows exactly its own scene",
    async ({ link, hash, scene }) => {
      const { page } = await open(hash, IPHONE);
      expect(await page.locator("#page").getAttribute("data-link")).toBe(link);
      const shown = await page.evaluate(() =>
        [...document.querySelectorAll("svg.scene")]
          .filter((svg) => getComputedStyle(svg).display !== "none")
          .map((svg) => svg.getAttribute("class")),
      );
      expect(shown).toEqual([`scene ${scene}`]);
    },
  );

  it.each(
    LINKS.flatMap(([link, hash]) => [
      { link, hash, device: "an iPhone", options: IPHONE },
      { link, hash, device: "an Android phone", options: ANDROID },
      { link, hash, device: "a computer", options: COMPUTER },
    ]),
  )(
    "a $link link on $device has a footer with both stores, privacy and support",
    async ({ hash, options }) => {
      const { page } = await open(hash, options);
      // By role finds only what is visible.
      const links = page.getByRole("contentinfo").getByRole("link");
      await expect(
        links.evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute("href")])),
      ).resolves.toEqual([
        ["App Store", APP_STORE_URL],
        ["Google Play", PLAY_STORE_URL],
        ["Privacy", "../privacy/"],
        ["Support", "../support/"],
      ]);
    },
  );

  it("shows the link that is opened next in the same tab, like a fresh page, without a request", async () => {
    const hashes = LINKS.map(([, hash]) => hash);
    const opened = await Promise.all(hashes.map((hash) => open(hash, IPHONE)));
    // All of the page, so nothing of the link before can stay.
    const fresh = await Promise.all(
      opened.map(({ page }) => page.locator("#page").evaluate((main) => main.outerHTML)),
    );
    const [{ page, requests }] = opened;
    const loaded = requests.length;
    // Each link after each other one, in one tab.
    const walk = hashes.flatMap((first) => {
      return hashes.filter((second) => second !== first).flatMap((second) => [first, second]);
    });
    const shown = await page.locator("#page").evaluate(async (main, links) => {
      const markups: string[] = [];
      for (const link of links) {
        const before = location.href;
        const changed = new Promise((resolve) => {
          addEventListener("hashchange", resolve, { once: true });
        });
        location.hash = link;
        if (location.href !== before) await changed;
        markups.push(main.outerHTML);
      }
      return markups;
    }, walk);
    expect(shown).toEqual(walk.map((hash) => fresh[hashes.indexOf(hash)]));
    expect(requests.length).toBe(loaded);
  });

  it("shows the album, both sections, and connects nowhere", async () => {
    const { page, requests, violations, dialogs } = await open(
      `i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`,
      IPHONE,
    );
    await expect(page.locator("#heading").textContent()).resolves.toBe(
      "Tom invited you to “Garden”",
    );
    const button = page.locator("#open");
    expect(await button.isVisible()).toBe(true);
    expect(await button.getAttribute("href")).toMatch(
      new RegExp(`^justus://join\\?i=${A}&o=${B}&e=\\d+&n=Garden&a=Tom$`),
    );
    expect(await page.locator("#stores").isVisible()).toBe(true);
    expect(requests.map((r) => r.url).sort()).toEqual([`${ORIGIN}join/`, `${ORIGIN}join/join.js`]);
    for (const r of requests) {
      expect(r.url).not.toContain(A);
      expect(r.headers).not.toContain(A);
    }
    expect(violations).toEqual([]);
    expect(dialogs).toEqual([]);
  });

  it.each([
    {
      device: "an iPhone",
      options: IPHONE,
      appStore: true,
      googlePlay: false,
      openShown: true,
    },
    {
      device: "an Android phone",
      options: ANDROID,
      appStore: false,
      googlePlay: true,
      openShown: true,
    },
    {
      device: "a touch screen that is neither",
      options: TOUCH_WINDOWS,
      appStore: true,
      googlePlay: true,
      openShown: true,
    },
    {
      device: "a computer without touch",
      options: COMPUTER,
      appStore: false,
      googlePlay: false,
      openShown: false,
    },
  ])(
    "on $device shows the stores and the button it should",
    async ({ options, appStore, googlePlay, openShown }) => {
      const { page } = await open(`i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`, options);
      expect(await page.locator("#app-store").isVisible()).toBe(appStore);
      expect(await page.locator("#google-play").isVisible()).toBe(googlePlay);
      expect(await page.locator("#open").isVisible()).toBe(openShown);
    },
  );

  it("on a computer without touch hides the button and the stores, and says to open the link on the phone", async () => {
    const { page } = await open(`c=${A}&m=${B}&n=Mac`, COMPUTER);
    expect(await page.locator("#open").isVisible()).toBe(false);
    expect(await page.locator("#stores").isVisible()).toBe(false);
    expect(await page.locator("#next").textContent()).toBe("Open this link on your phone.");
  });

  it("on a computer an album link shows its about text and the line to open it on the phone, and no button, store or come-back", async () => {
    const { page } = await open(`i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`, COMPUTER);
    expect(await page.locator("#about").isVisible()).toBe(true);
    expect(await page.locator("#next").textContent()).toBe("Open this link on your phone.");
    expect(await page.locator("#open").isVisible()).toBe(false);
    expect(await page.locator("#stores").isVisible()).toBe(false);
    expect(await page.locator("#come-back").isVisible()).toBe(false);
  });

  it("shows the line under the button for a computer link", async () => {
    const { page } = await open(`c=${A}&m=${B}&n=Mac`, IPHONE);
    expect(await page.locator("#next").textContent()).toBe(
      "If you lose your phone, you can get back the albums your Mac has saved.",
    );
    expect(await page.locator("#next").isVisible()).toBe(true);
  });

  it.each([
    { link: "album", hash: `i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom` },
    { link: "album with no owner name", hash: `i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=` },
    { link: "friend", hash: `f=${A}&o=${B}&a=Tom` },
    { link: "new phone", hash: `b=${A}&m=${B}&n=Mac` },
  ])("has no line under the button for the $link link", async ({ hash }) => {
    const { page } = await open(hash, IPHONE);
    expect(await page.locator("#next").isVisible()).toBe(false);
  });

  it.each([
    {
      link: "album",
      hash: `i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`,
      order: ["heading", "about", "stores", "come-back", "open"],
    },
    {
      link: "friend",
      hash: `f=${A}&o=${B}&a=Tom`,
      order: ["heading", "about", "stores", "come-back", "open"],
    },
    {
      link: "computer",
      hash: `c=${A}&m=${B}&n=Mac`,
      order: ["heading", "open", "next", "get-heading", "stores", "come-back"],
    },
    {
      link: "new phone",
      hash: `b=${A}&m=${B}&n=Mac`,
      order: ["heading", "open", "get-heading", "stores", "come-back"],
    },
  ])(
    "on an iPhone shows the parts of the $link link in order, top to bottom",
    async ({ hash, order }) => {
      const { page } = await open(hash, IPHONE);
      const parts = page.locator("#words > *");
      const shown: string[] = [];
      let top = -Infinity;
      for (let i = 0; i < (await parts.count()); i++) {
        const part = parts.nth(i);
        if (!(await part.isVisible())) continue;
        const box = await part.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThan(top);
        top = box!.y;
        shown.push((await part.getAttribute("id")) ?? "");
      }
      expect(shown).toEqual(order);
    },
  );

  it.each([
    { store: "in the first step", name: "Get Justus for iPhone" },
    { store: "in the footer", name: "App Store" },
  ])(
    "sets the step to get for an album, to open once the store $store is tapped, and to get again for a friend link opened next",
    async ({ name }) => {
      const { page } = await open(`i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`, IPHONE);
      await expect.poll(() => page.locator("#page").getAttribute("data-step")).toBe("get");
      // The store link would leave the page: stop the navigation, the step still changes.
      await page.evaluate(() =>
        document.addEventListener("click", (e) => e.preventDefault(), { capture: true }),
      );
      await page.getByRole("link", { name }).click();
      await expect.poll(() => page.locator("#page").getAttribute("data-step")).toBe("open");
      await page.evaluate((hash) => {
        location.hash = hash;
      }, `f=${A}&o=${B}&a=Tom`);
      await expect.poll(() => page.locator("#page").getAttribute("data-step")).toBe("get");
    },
  );

  it.each([
    { link: "album", hash: `i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=Tom`, about: true },
    { link: "friend", hash: `f=${A}&o=${B}&a=Tom`, about: true },
    { link: "computer", hash: `c=${A}&m=${B}&n=Mac`, about: false },
    { link: "new phone", hash: `b=${A}&m=${B}&n=Mac`, about: false },
  ])("shows the about text for the $link link: $about", async ({ hash, about }) => {
    const { page } = await open(hash, IPHONE);
    expect(await page.locator("#about").isVisible()).toBe(about);
  });

  it("gives a broken link no button and no store", async () => {
    const { page } = await open(`i=javascript:alert(1)&o=${B}`, IPHONE);
    expect(await page.locator("#open").getAttribute("href")).toBeNull();
    expect(await page.locator("#open").isVisible()).toBe(false);
    expect(await page.locator("#stores").isVisible()).toBe(false);
  });

  it("says different things for a link of a person and for the own computer's link", async () => {
    const person = await open(`i=javascript:alert(1)&o=${B}`, IPHONE);
    expect(await person.page.locator("#next").textContent()).toBe(
      "Ask the person who sent it to send it again.",
    );
    const own = await open(`c=zz&m=${B}&n=Mac`, IPHONE);
    expect(await own.page.locator("#next").textContent()).toBe("Show a new code on your computer.");
  });

  it.each([
    { platform: "darwin", ending: "your Mac" },
    { platform: "win32", ending: "your Windows PC" },
    { platform: "linux", ending: "your Linux computer" },
    { platform: "freebsd", ending: "your computer" },
    { platform: "ios", ending: "your iPhone" },
    { platform: "android", ending: "your Android phone" },
    { platform: "linux", isPhone: true, ending: "your phone" },
  ])("names an unnamed backup on $platform as $ending", async ({ platform, isPhone, ending }) => {
    const name = nameOfDevice(platform, { isPhone: isPhone === true });
    const { page } = await open(queryOf({ c: A, m: B, n: name }), IPHONE);
    expect(await page.locator("#heading").textContent()).toBe(`Save your albums on ${ending}`);
  });

  it("names a computer with no name your computer, and keeps a given name", async () => {
    const unnamed = await open(`c=${A}&m=${B}&n=`, IPHONE);
    expect(await unnamed.page.locator("#heading").textContent()).toBe(
      "Save your albums on your computer",
    );
    const named = await open(queryOf({ c: A, m: B, n: "Home Mac" }), IPHONE);
    expect(await named.page.locator("#heading").textContent()).toBe("Save your albums on Home Mac");
  });

  it("says who invited you when the album has no name", async () => {
    const { page } = await open(`i=${A}&o=${B}&e=${FUTURE}&n=&a=Tom`, IPHONE);
    expect(await page.locator("#heading").textContent()).toBe("Tom invited you to an album");
  });

  it("says who wants to be friends, and hands the link to the app", async () => {
    const { page } = await open(`f=${A}&o=${B}&a=Tom`, IPHONE);
    expect(await page.locator("#heading").textContent()).toBe("Tom wants to be friends");
    expect(await page.locator("#open").getAttribute("href")).toBe(
      `justus://join?f=${A}&o=${B}&a=Tom`,
    );
  });

  it("says whose albums come back, and hands the new-phone link to the app", async () => {
    const { page } = await open(`b=${A}&m=${B}&n=Mac`, IPHONE);
    expect(await page.locator("#heading").textContent()).toBe("Get your albums back from your Mac");
    expect(await page.locator("#open").getAttribute("href")).toBe(
      `justus://join?b=${A}&m=${B}&n=Mac`,
    );
  });

  it("writes names as text only", async () => {
    const img = encodeURIComponent("<img src=x onerror=alert(1)>");
    const { page, dialogs } = await open(`i=${A}&o=${B}&e=${FUTURE}&n=${img}&a=${img}`, IPHONE);
    expect(await page.locator("#heading").textContent()).toContain("<img src=x onerror=alert(1)>");
    expect(await page.locator("#heading img").count()).toBe(0);
    expect(dialogs).toEqual([]);
  });

  it.each([320, 390])(
    "has no sideways scroll at %i wide, with names of 80 characters and no spaces",
    async (width) => {
      const long = "B".repeat(80);
      const hash = `i=${A}&o=${B}&e=${FUTURE}&n=${long}&a=${long}`;
      const { page } = await open(hash, { ...IPHONE, viewport: { width, height: 640 } });
      const fits = await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      );
      expect(fits).toBe(true);
    },
  );

  it("says Someone and the person who invited you when the names are missing", async () => {
    const { page } = await open(`i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=`, IPHONE);
    expect(await page.locator("#heading").textContent()).toBe("Someone invited you to “Garden”");
    const dollar = encodeURIComponent("$&");
    const again = await open(`i=${A}&o=${B}&e=${FUTURE}&n=Garden&a=${dollar}`, IPHONE);
    expect(await again.page.locator("#heading").textContent()).toBe("$& invited you to “Garden”");
  });
});

describe("a name in a link, in a browser", () => {
  const getBrowser = shareBrowser();
  const open = openers(getBrowser);
  const TRICK = `Call +47 000 \u202Eevil\u0007\n${"x".repeat(3000)}`;

  const tricks: Record<string, string>[] = [
    { f: A, o: B, a: TRICK },
    { c: A, m: B, n: TRICK },
    { b: A, m: B, n: TRICK },
    { i: A, o: B, n: TRICK, a: TRICK },
  ];
  it.each(tricks)("is cut and shown without hidden characters: %o", async (fields) => {
    const { page } = await open(queryOf(fields), IPHONE);
    const heading = (await page.locator("#heading").textContent()) ?? "";
    const line = (await page.locator("#next").textContent()) ?? "";
    expect(heading).toContain("Call +47 000 evil xxx");
    // Two names of 80 and the sentence around them.
    expect(heading.length).toBeLessThan(200);
    expect(line.length).toBeLessThan(200);
    expect(heading + line).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });

  it("keeps an emoji that is made of several, and a name of 80 emoji whole", async () => {
    const family = await open(queryOf({ f: A, o: B, a: "👨‍👩‍👧 Tom" }), IPHONE);
    expect(await family.page.locator("#heading").textContent()).toBe("👨‍👩‍👧 Tom wants to be friends");
    const long = "🌴".repeat(80);
    const palms = await open(queryOf({ f: A, o: B, a: `${long}🌴` }), IPHONE);
    expect(await palms.page.locator("#heading").textContent()).toBe(`${long} wants to be friends`);
  });
});

describe("join page words", () => {
  const en: Record<string, { text: string; status: string }> = JSON.parse(
    readFileSync(join(import.meta.dirname, "../apps/web/src/copy/en.json"), "utf8"),
  );
  const source = readFileSync(join(publicDir, "join/join.js"), "utf8");
  const html = readFileSync(join(publicDir, "join/index.html"), "utf8");
  const collapse = (text: string) => text.replace(/\s+/g, " ").trim();
  const ids = Object.keys(en).filter((id) => id.startsWith("join_page."));
  it("has at least one entry", () => {
    expect(ids.length).toBeGreaterThan(0);
  });
  for (const id of ids) {
    it(`keeps ${id} equal in join.js or index.html`, () => {
      expect(["draft", "approved"]).toContain(en[id].status);
      const inSource = source.includes(JSON.stringify(en[id].text));
      const inPage = collapse(html).includes(collapse(en[id].text));
      expect(
        inSource || inPage,
        `join.js or index.html must hold the exact text of en.json ${id}; change both`,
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
    // Once in the first step, once in the footer.
    expect(links).toEqual([APP_STORE_URL, PLAY_STORE_URL, APP_STORE_URL, PLAY_STORE_URL]);
  });
  it("names the preview picture at the page's own address", () => {
    const image = html.match(/<meta\s+property="og:image"\s+content="([^"]*)"/)?.[1];
    expect(image).toBe(`${ORIGIN}join/preview.png`);
  });
  it("has the preview picture, a PNG of 1200 by 630", () => {
    const file = join(publicDir, "join/preview.png");
    expect(existsSync(file)).toBe(true);
    const png = readFileSync(file);
    expect(png.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    );
    expect(png.subarray(12, 16).toString("latin1")).toBe("IHDR");
    expect({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) }).toEqual({
      width: 1200,
      height: 630,
    });
  });
});
