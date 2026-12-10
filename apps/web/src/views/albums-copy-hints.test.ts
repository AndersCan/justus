// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { joinPanel } from "./albums";

vi.mock("../gateway", () => ({
  gateway: {},
}));

describe("albums copy hints", () => {
  test("the start-screen invite link box has a hint saying where the link comes from", () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    const hint = host.querySelector<HTMLElement>('[data-copy-id="albums.invite_link_hint"]');
    expect(hint?.textContent?.trim()).toBe(copy("albums.invite_link_hint"));
    expect(hint?.closest(".text-muted")).not.toBeNull();
  });
});
