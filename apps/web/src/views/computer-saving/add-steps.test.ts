// @vitest-environment happy-dom
import { html, render, type TemplateResult } from "lit-html";
import { describe, expect, test } from "vite-plus/test";
import { type AddStage, stepList, stepsOnComputer, stepsOnPhone } from "./add-steps";

interface RowOptions {
  index: number;
}

function mount(template: TemplateResult): HTMLElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

function rows(host: HTMLElement): HTMLLIElement[] {
  return [...host.querySelectorAll<HTMLLIElement>("li[data-step]")];
}

function rowAt(host: HTMLElement, options: RowOptions): HTMLLIElement {
  const found = rows(host)[options.index];
  if (found === undefined) throw new Error(`no row ${options.index}`);
  return found;
}

/** The label span of a row: the last child, after the icon box. */
function labelOf(stepRow: HTMLElement): HTMLElement {
  const label = stepRow.lastElementChild;
  if (!(label instanceof HTMLElement)) throw new Error("no label");
  return label;
}

function words(text: string): TemplateResult {
  return html`<span>${text}</span>`;
}

describe("stepList", () => {
  test("renders an ol with role list and one li per step, in order", () => {
    const host = mount(
      stepList([
        { state: "done", label: words("a") },
        { state: "now", label: words("b") },
        { state: "next", label: words("c") },
      ]),
    );
    expect(host.querySelector("ol[data-add-steps][role='list']")).not.toBeNull();
    expect(rows(host).map((stepRow) => stepRow.getAttribute("data-step"))).toEqual([
      "done",
      "now",
      "next",
    ]);
  });

  test("each li is a 20px aria-hidden icon box with the label beside it", () => {
    const host = mount(stepList([{ state: "done", label: words("a") }]));
    const stepRow = rowAt(host, { index: 0 });
    const box = stepRow.firstElementChild;
    expect([
      stepRow.children.length,
      box?.classList.contains("size-5"),
      box?.getAttribute("aria-hidden"),
      labelOf(stepRow).textContent,
    ]).toEqual([2, true, "true", "a"]);
  });

  test("done shows the check icon in text-ok-fg, label text-fg", () => {
    const host = mount(stepList([{ state: "done", label: words("a") }]));
    const stepRow = rowAt(host, { index: 0 });
    expect(stepRow.querySelector(".text-ok-fg svg")).not.toBeNull();
    expect(labelOf(stepRow).classList.contains("text-fg")).toBe(true);
    expect(labelOf(stepRow).classList.contains("font-medium")).toBe(false);
  });

  test("now shows the spinner, bold text-fg label, and aria-current step", () => {
    const host = mount(stepList([{ state: "now", label: words("a") }]));
    const stepRow = rowAt(host, { index: 0 });
    expect(stepRow.querySelector(".animate-spin")).not.toBeNull();
    expect(labelOf(stepRow).classList.contains("font-medium")).toBe(true);
    expect(labelOf(stepRow).classList.contains("text-fg")).toBe(true);
    expect(stepRow.getAttribute("aria-current")).toBe("step");
  });

  test("only the now row has aria-current", () => {
    const host = mount(
      stepList([
        { state: "done", label: words("a") },
        { state: "now", label: words("b") },
        { state: "next", label: words("c") },
      ]),
    );
    expect(rows(host).map((stepRow) => stepRow.hasAttribute("aria-current"))).toEqual([
      false,
      true,
      false,
    ]);
  });

  test("next shows an empty ring with no icon, label text-muted", () => {
    const host = mount(stepList([{ state: "next", label: words("a") }]));
    const stepRow = rowAt(host, { index: 0 });
    const box = stepRow.firstElementChild;
    expect(box?.querySelector(".border-line")).not.toBeNull();
    expect(box?.querySelector("svg, .animate-spin")).toBeNull();
    expect(labelOf(stepRow).classList.contains("text-muted")).toBe(true);
  });

  test("text is text-sm, the list has mt-3 and gap-2 between rows", () => {
    const host = mount(stepList([{ state: "done", label: words("a") }]));
    const list = host.querySelector("ol");
    expect([
      list?.classList.contains("text-sm"),
      list?.classList.contains("mt-3"),
      list?.classList.contains("gap-2"),
    ]).toEqual([true, true, true]);
  });
});

function idsOf(host: HTMLElement) {
  return rows(host).map((stepRow) => [
    stepRow.getAttribute("data-step"),
    stepRow.querySelector("[data-copy-id]")?.getAttribute("data-copy-id"),
  ]);
}

describe("stepsOnComputer", () => {
  test.each<{ stage: AddStage; steps: string[][] }>([
    {
      stage: "adding",
      steps: [
        ["done", "own_computers.found_phone"],
        ["now", "own_computers.adding_this"],
        ["next", "own_computers.saving_albums"],
      ],
    },
    {
      stage: "getting",
      steps: [
        ["done", "own_computers.found_phone"],
        ["done", "own_computers.added_this"],
        ["now", "own_computers.saving_albums"],
      ],
    },
  ])("$stage", ({ stage, steps }) => {
    expect(idsOf(mount(stepsOnComputer(stage)))).toEqual(steps);
  });
});

describe("stepsOnPhone", () => {
  test("names the computer in the first two steps", () => {
    const host = mount(stepsOnPhone("Home Mac", { stage: "adding" }));
    expect(rows(host).map((stepRow) => labelOf(stepRow).textContent)).toEqual([
      "Found Home Mac",
      "Adding Home Mac",
      "Saving your albums",
    ]);
  });

  test("has everything once all is saved", () => {
    expect(idsOf(mount(stepsOnPhone("Home Mac", { stage: "done" })))).toEqual([
      ["done", "own_computers.found_name"],
      ["done", "own_computers.is_added"],
      ["done", "own_computers.has_everything_here"],
    ]);
  });

  test("has no step for the albums when what it has can't be said", () => {
    expect(idsOf(mount(stepsOnPhone("Home Mac", { stage: "added" })))).toEqual([
      ["done", "own_computers.found_name"],
      ["done", "own_computers.is_added"],
    ]);
  });
});
