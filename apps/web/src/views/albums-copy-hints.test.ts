// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { joinPanel } from "./albums";

vi.mock("../gateway", () => ({
  gateway: {},
}));

describe("albums copy hints", () => {
  test("the start-screen invite link box has no hint under it", () => {
    const host = document.createElement("div");
    render(joinPanel(), host);
    expect(host.querySelector('[data-copy-id="albums.invite_link_hint"]')).toBeNull();
    expect(host.querySelector("[data-join-input]")).not.toBeNull();
  });
});
