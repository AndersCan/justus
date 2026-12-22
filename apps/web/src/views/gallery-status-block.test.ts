// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";

vi.mock("./looked-at", () => ({ lookedAt: vi.fn(), flushLooked: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    seen: {
      read: vi.fn(async () => [null, { seen: { version: 1, known: { f1: ["a"] } } }]),
      write: vi.fn(async () => [null, {}]),
    },
  },
}));

const { albumAddRow, scopeEmptyState } = await import("./gallery");

const album = { id: "f1", name: "Trip", role: "member", members: 2 };
const removed = { ...album, role: "reader", notice: { kind: "removed" } };
const host = () => {
  const root = document.createElement("div");
  document.body.append(root);
  return root;
};
afterEach(() => document.body.replaceChildren());

describe("empty-state card (#1166)", () => {
  it("is drawn with design's card class, not hand-written surface classes", () => {
    const root = host();
    render(scopeEmptyState({ folders: [album] } as never, {} as never, album as never), root);
    const card = root.querySelector("h2")!.parentElement!;
    expect(card.classList.contains("ui-card")).toBe(true);
    expect(card.classList.contains("rounded-3xl")).toBe(false);
    expect(card.classList.contains("ring-1")).toBe(false);
  });
});

describe("removed-album status line (#1105)", () => {
  it("is the same role=status element before and after the album is removed", () => {
    const root = host();
    render(albumAddRow({ status: null, folders: [album] } as never, album as never), root);
    const before = root.querySelector("[role=status]");
    if (!before) throw new Error("no status region drawn");
    expect({ class: before.className, text: (before.textContent ?? "").trim() }).toEqual({
      class: "sr-only",
      text: "",
    });
    render(albumAddRow({ status: null, folders: [removed] } as never, removed as never), root);
    expect(root.querySelector("[role=status]")).toBe(before);
    expect({ class: before.className, text: (before.textContent ?? "").trim() }).toEqual({
      class: "text-sm text-muted",
      text: "You're no longer in Trip. You can still see the photos and videos you have.",
    });
  });
});
