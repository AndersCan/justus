// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { expect, it } from "vite-plus/test";
import { createFailedCalls } from "../utils/failed-calls";
import { errorDetails } from "./error-details";

const options = {
  version: "1.3.0",
  userAgent: "Phone/1",
  failed: createFailedCalls(() => Date.UTC(2026, 11, 26)),
  writeClipboard: () => Promise.resolve(),
};

it("the details are closed and show the report in a selectable block", () => {
  const host = document.createElement("div");
  render(errorDetails("HTTP 409", options), host);
  expect({
    open: host.querySelector("details")?.open,
    summary: host.querySelector("summary")?.textContent?.trim(),
    report: host.querySelector("pre")?.textContent,
  }).toEqual({
    open: false,
    summary: "Details",
    report: "Error: HTTP 409\nJustus: 1.3.0\nBrowser: Phone/1",
  });
});

it("Copy writes exactly the shown text", () => {
  const host = document.createElement("div");
  const written: string[] = [];
  render(
    errorDetails("HTTP 409", {
      ...options,
      writeClipboard: (text) => {
        written.push(text);
        return Promise.resolve();
      },
    }),
    host,
  );
  host.querySelector("button")?.click();
  expect(written).toEqual([host.querySelector("pre")?.textContent]);
});

it("the call and time of a remembered failure are shown", () => {
  const failed = createFailedCalls(() => Date.UTC(2026, 11, 26, 12, 30, 5));
  failed.record("session login rejected", "justus.photos/list");
  const host = document.createElement("div");
  render(errorDetails("session login rejected", { ...options, failed }), host);
  expect(host.querySelector("pre")?.textContent).toEqual(
    [
      "Error: session login rejected",
      "Call: justus.photos/list",
      "Time: 2026-12-26T12:30:05.000Z",
      "Justus: 1.3.0",
      "Browser: Phone/1",
    ].join("\n"),
  );
});

it("clicks inside do not reach the surrounding row", () => {
  const host = document.createElement("div");
  const reached: string[] = [];
  const onRow = () => reached.push("row");
  render(html`<div @click=${onRow}>${errorDetails("HTTP 409", options)}</div>`, host);
  host.querySelector("summary")?.click();
  host.querySelector("button")?.click();
  host.querySelector("pre")?.click();
  expect(reached).toEqual([]);
});
