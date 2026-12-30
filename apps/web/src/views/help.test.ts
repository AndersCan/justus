// @vitest-environment happy-dom
import { render } from "lit-html";
import { describe, expect, test, vi } from "vite-plus/test";

vi.mock("../gateway", () => ({ gateway: {} }));

import { HELP_QA, helpView } from "./help";

const answers = HELP_QA.flatMap((item) => item.a);
const everything = HELP_QA.flatMap((item) => [item.q, ...item.a]);

describe("help copy", () => {
  test("album visibility says a link alone shows no photos", () => {
    const item = HELP_QA.find((x) => x.q === "Who can see an album?");
    expect(item?.a.some((p) => p.includes("shows no photos"))).toBe(true);
  });

  test("no stale invite-link claims", () => {
    for (const p of answers) {
      expect(p).not.toContain("before the Admin approves");
      expect(p).not.toContain("kept the invite link");
    }
  });

  test("backup answer follows lost phone", () => {
    const qs = HELP_QA.map((x) => x.q);
    expect(qs.indexOf("Is Justus a backup?")).toBe(qs.indexOf("What if I lose my phone?") + 1);
  });

  test("avoids words the glossary rejects", () => {
    for (const t of everything) {
      expect(t).not.toMatch(/owner|online/i);
    }
  });
});

test("Help tells everybody what the two kinds of album hold, and what can be saved from each", () => {
  const host = document.createElement("div");
  render(helpView(), host);
  expect(host.textContent).toContain("Yes, in an album that holds originals.");
  expect(host.textContent).toContain("In an album of smaller copies");
  expect(host.textContent).toContain("From an album of originals, unless its Admin turned it off");
});
