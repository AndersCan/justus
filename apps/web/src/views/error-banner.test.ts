// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, it, vi } from "vite-plus/test";
import { errorBanner } from "./error-banner";

const calls = vi.hoisted((): string[] => []);
vi.mock("../transport", () => ({ reconnect: () => calls.push("reconnect") }));

it("Retry brings a stopped connection back before it asks again", () => {
  const host = document.createElement("div");
  render(
    errorBanner("WebSocket disconnected", {
      whatFailed: "Couldn't load.",
      onRetry: () => calls.push("retry"),
    }),
    host,
  );
  host.querySelector("button")?.click();
  expect(calls).toEqual(["reconnect", "retry"]);
});

it("an unknown error says what failed, with the raw text under Details", () => {
  const host = document.createElement("div");
  render(errorBanner("drive core closed", { whatFailed: "Couldn't load your photos." }), host);
  const banner = host.querySelector('[role="alert"]');
  expect(banner?.textContent).toContain("Couldn't load your photos.");
  expect(banner?.querySelector("details pre")?.textContent).toContain("Error: drive core closed");
});
