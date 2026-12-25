// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { presenceLine } from "./gallery";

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
  render(presenceLine(s, { connectingTo, clock: { now: Date.now() } }), host);
  return host.textContent?.replace(/\s+/g, " ").trim();
};

describe("presenceLine", () => {
  test("while connecting it says who", () => {
    expect(draw(status(false), "Ada")).toBe("Connecting to Ada…");
  });

  test("after the wait it says nobody is connected", () => {
    expect(draw(status(false), undefined)).toBe("Nobody connected right now");
  });

  test("someone connected wins over connecting", () => {
    expect(draw(status(true), "Ada")).toBe("1 connected now");
  });

  test("alone wins over connecting", () => {
    const alone = { folder: { id: "f1" }, members: [{ key: "k0", name: "Me", connected: true }] };
    expect(draw(alone as never, "Ada")).toBe("Only you so far");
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
      render(presenceLine(s, { connectingTo: undefined, clock: { now } }), host);
      return host.textContent?.replace(/\s+/g, " ").trim();
    };
    expect(at(lostAt(10_000))).toBe("1 connected now");
    expect(at(lostAt(30_000))).toBe("Nobody connected right now");
  });
});

describe("presenceLine alone: Only you so far", () => {
  function aloneIn(role: string) {
    return {
      folder: { id: "f1", role },
      members: [{ key: "k0", name: "Me", connected: true }],
    } as never;
  }
  function drawAlone(soloStatus: never) {
    const host = document.createElement("div");
    render(presenceLine(soloStatus, { connectingTo: undefined, clock: { now: Date.now() } }), host);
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
