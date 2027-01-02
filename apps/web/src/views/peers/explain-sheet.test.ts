// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { copy } from "../../copy/copy";
import { explain } from "../../machines/peers/explain";
import { explainBody, explainButton, explainSheetView } from "./explain-sheet";

function renderInto(template: ReturnType<typeof explainBody>): HTMLDivElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

afterEach(() => {
  explain.close();
  document.body.replaceChildren();
});

describe("explainBody", () => {
  it("has a row for each of the seven things the page shows, in order", () => {
    const rows = [...renderInto(explainBody()).querySelectorAll("li")];
    expect(rows.map((row) => row.textContent?.replace(/\s+/g, " ").trim())).toEqual([
      `${copy("peers.explain_dots")} ${copy("peers.explain_dots_lit")} ${copy("peers.explain_dots_photos")}`,
      copy("peers.explain_connected"),
      copy("peers.explain_trying"),
      copy("peers.explain_broken"),
      `${copy("own_computers.photos_left_here", { n: 3 })} ${copy("peers.explain_photos_left")}`,
      `${copy("own_computers.has_everything_here")} ${copy("peers.explain_has_everything")}`,
      `${copy("peers.not_found")} ${copy("peers.explain_not_found")}`,
    ]);
  });

  it("draws the first four rows with the page's classes, hidden from screen readers", () => {
    const rows = [...renderInto(explainBody()).querySelectorAll("li")];
    const drawn = rows.slice(0, 4);
    for (const row of drawn) {
      const drawing = row.querySelector("svg");
      expect(drawing?.getAttribute("aria-hidden")).toBe("true");
      expect(drawing?.classList.contains("peer-drawing")).toBe(true);
    }
    expect(drawn[0]?.querySelectorAll(".peer-dot").length).toBe(3);
    expect(drawn[0]?.querySelectorAll(".peer-dot-lit").length).toBe(1);
    expect(drawn[1]?.querySelector(".peer-line-open")).not.toBeNull();
    expect(drawn[1]?.querySelector(".peer-line-flow")).not.toBeNull();
    expect(drawn[2]?.querySelector(".peer-line-trying")).not.toBeNull();
    expect(drawn[3]?.querySelector(".peer-line-reached")).not.toBeNull();
    expect(drawn[3]?.querySelector(".peer-line-missed")).not.toBeNull();
    expect(drawn[3]?.querySelector(".peer-line-cross")).not.toBeNull();
  });

  it("gives the three statuses no drawing", () => {
    const rows = [...renderInto(explainBody()).querySelectorAll("li")];
    for (const row of rows.slice(4)) expect(row.querySelector("svg")).toBeNull();
  });
});

describe("explainSheetView", () => {
  it("opens with the title and closes with Close", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(explainSheetView(), host);
    expect(host.querySelector("dialog")).toBeNull();

    explain.open();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    render(explainSheetView(), host);
    const dialog = host.querySelector("dialog");
    expect(dialog?.getAttribute("aria-label")).toBe(copy("peers.explain_title"));
    expect(dialog?.querySelectorAll("[data-explain-list] > li").length).toBe(7);

    explain.close();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    render(explainSheetView(), host);
    expect(host.querySelector("dialog")).toBeNull();
  });

  it("has a button named by the title", () => {
    const host = renderInto(explainButton());
    const button = host.querySelector("button");
    expect(button?.getAttribute("aria-label")).toBe(copy("peers.explain_title"));
  });
});
