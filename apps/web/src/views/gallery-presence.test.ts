// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { presenceStrip, whoIsIn } from "./gallery";

vi.mock("../gateway", () => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));

const status = (otherConnected: boolean) =>
  ({
    folder: { id: "f1" },
    members: [
      { key: "k0", name: "Me", connected: true },
      { key: "k1", name: "Ada", admin: true, connected: otherConnected },
    ],
  }) as never;

const draw = (s: never, connectingTo: string | undefined) => {
  const host = document.createElement("div");
  render(presenceStrip(s, connectingTo, { now: Date.now() }), host);
  const label = host.querySelector("span.inline-flex");
  return { text: label?.textContent?.replace(/\s+/g, " ").trim(), html: label?.innerHTML ?? "" };
};

describe("presenceStrip", () => {
  test("while connecting it says who, with a still dot", () => {
    const { text, html } = draw(status(false), "Ada");
    expect(text).toBe("Connecting to Ada…");
    expect(html).not.toContain("animate-pulse");
  });

  test("after the wait it says nobody is connected, with a pulsing dot", () => {
    const { text, html } = draw(status(false), undefined);
    expect(text).toBe("Nobody connected right now");
    expect(html).toContain("animate-pulse");
  });

  test("someone connected wins over connecting", () => {
    const { text, html } = draw(status(true), "Ada");
    expect(text).toBe("1 connected now");
    expect(html).toContain("bg-ok");
  });

  test("alone wins over connecting", () => {
    const alone = { folder: { id: "f1" }, members: [{ key: "k0", name: "Me", connected: true }] };
    expect(draw(alone as never, "Ada").text).toBe("Only you so far");
  });

  test("a friend lost 10 s ago still counts as connected; at 30 s he does not", () => {
    const now = 1_000_000;
    const lostAt = (ago: number) =>
      ({
        folder: { id: "f1" },
        members: [
          { key: "k0", name: "Me", connected: true },
          { key: "k1", name: "Ada", admin: true, connected: false, lastSeenAt: now - ago },
        ],
      }) as never;
    const at = (s: never) => {
      const host = document.createElement("div");
      render(presenceStrip(s, undefined, { now }), host);
      return host.querySelector("span.inline-flex")?.textContent?.replace(/\s+/g, " ").trim();
    };
    expect(at(lostAt(10_000))).toBe("1 connected now");
    expect(at(lostAt(30_000))).toBe("Nobody connected right now");
  });
});

describe("presenceStrip alone: Only you so far", () => {
  function aloneIn(role: string) {
    return {
      folder: { id: "f1", role },
      members: [{ key: "k0", name: "Me", connected: true }],
    } as never;
  }
  function drawAlone(soloStatus: never) {
    const host = document.createElement("div");
    render(presenceStrip(soloStatus, undefined, { now: Date.now() }), host);
    return host;
  }

  test("a solo Admin's Only you so far links to People", () => {
    const host = drawAlone(aloneIn("creator"));
    const link = host.querySelector('a[href="/sharing/f1"]');
    expect(link?.textContent?.trim()).toBe("Only you so far");
  });

  test("a solo member sees the same text with no link", () => {
    const host = drawAlone(aloneIn("member"));
    expect(host.textContent?.replace(/\s+/g, " ").trim()).toBe("Only you so far");
    expect(host.querySelector("a")).toBeNull();
  });

  test("a solo reader sees the same text with no link", () => {
    const host = drawAlone(aloneIn("reader"));
    expect(host.textContent?.replace(/\s+/g, " ").trim()).toBe("Only you so far");
    expect(host.querySelector("a")).toBeNull();
  });
});

describe("whoIsIn", () => {
  const people = (names: string[]) =>
    ({
      folder: { id: "f1" },
      members: ["Me", ...names].map((name, i) => ({ key: `k${i}`, name, connected: true })),
    }) as never;
  const text = (s: never, friends: Record<string, string> = {}) => {
    const host = document.createElement("div");
    render(whoIsIn(s, friends), host);
    return host.querySelector("[data-who-is-in]")?.textContent?.replace(/\s+/g, " ").trim();
  };

  test("nobody else: nothing", () => {
    expect(whoIsIn(people([]), {})).toBeUndefined();
  });

  test("one and four others are all named, you are not", () => {
    expect(text(people(["Ben"]))).toBe("With Ben");
    expect(text(people(["Ben", "Cy", "Di", "Ed"]))).toBe("With Ben, Cy, Di, Ed");
  });

  test("five others: three names, then how many more", () => {
    expect(text(people(["A", "B", "C", "D", "E"]))).toBe("With A, B, C, 2 more");
  });

  test("a typed name equal to a saved friend's reads Not your friend, never the name", () => {
    const s = {
      folder: { id: "f1" },
      members: [
        { key: "k0", name: "Me", connected: true },
        { key: "k1", name: "Anna", identity: "other", connected: true },
      ],
    } as never;
    expect(text(s, { friendKey: "Anna" })).toBe(
      `With ${copy("album.not_your_friend", { clash: "Anna" })}`,
    );
  });

  test("a saved friend reads by the saved name, never as Not your friend", () => {
    const s = {
      folder: { id: "f1" },
      members: [
        { key: "k0", name: "Me", connected: true },
        { key: "k1", name: "anna", identity: "id1", connected: true },
      ],
    } as never;
    expect(text(s, { id1: "Anna" })).toBe("With Anna");
  });
});
