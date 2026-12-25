// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, it, vi } from "vite-plus/test";
import { errorBanner } from "./error-banner";

const calls = vi.hoisted((): string[] => []);
vi.mock("../transport", () => ({ reconnect: () => calls.push("reconnect") }));

it("Retry brings a stopped connection back before it asks again", () => {
  const host = document.createElement("div");
  render(
    errorBanner("WebSocket disconnected", () => calls.push("retry")),
    host,
  );
  host.querySelector("button")?.click();
  expect(calls).toEqual(["reconnect", "retry"]);
});
