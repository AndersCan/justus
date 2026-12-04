// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { html, render } from "lit-html";
import { listRow } from "#design/components/list-row.ts";

interface Shape {
  tag: string;
  attrs: Record<string, string>;
  text: string;
  children: Shape[];
}

interface NodeOptions {
  tag: string;
  attrs?: Record<string, string>;
  text?: string;
  children?: Shape[];
}

/** The rendered tree as plain values; class names are checked by their own tests. */
function shape(node: Element): Shape {
  const attrs: Record<string, string> = {};
  for (const a of Array.from(node.attributes)) {
    if (a.name !== "class") attrs[a.name] = a.value;
  }
  const children: Shape[] = [];
  for (const child of Array.from(node.children)) children.push(shape(child));
  return {
    tag: node.tagName.toLowerCase(),
    attrs,
    text: children.length === 0 ? (node.textContent ?? "") : "",
    children,
  };
}

function node(options: NodeOptions): Shape {
  return {
    tag: options.tag,
    attrs: options.attrs ?? {},
    text: options.text ?? "",
    children: options.children ?? [],
  };
}

function mount(template: ReturnType<typeof listRow>): HTMLElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

function titleAndSubtitle(title: string, subtitle: string): Shape[] {
  return [node({ tag: "span", text: title }), node({ tag: "span", text: subtitle })];
}

describe("listRow", () => {
  it("with href draws one link with the label as its accessible name", () => {
    const host = mount(
      listRow({ title: "Summer", subtitle: "Yours", href: "/a", label: "Open Summer" }),
    );
    expect(shape(host)).toEqual(
      node({
        tag: "div",
        children: [
          node({
            tag: "a",
            attrs: { href: "/a", "aria-label": "Open Summer" },
            children: [node({ tag: "span", children: titleAndSubtitle("Summer", "Yours") })],
          }),
        ],
      }),
    );
  });

  it("with onClick draws one button that calls the handler on click", () => {
    let clicks = 0;
    const host = mount(
      listRow({
        title: "Summer",
        subtitle: "Yours",
        onClick: () => (clicks += 1),
        autofocus: true,
      }),
    );
    expect(shape(host)).toEqual(
      node({
        tag: "div",
        children: [
          node({
            tag: "button",
            attrs: { type: "button", autofocus: "" },
            children: [node({ tag: "span", children: titleAndSubtitle("Summer", "Yours") })],
          }),
        ],
      }),
    );
    host.querySelector("button")?.click();
    expect(clicks).toBe(1);
  });

  it("with neither href nor onClick draws a plain div and no link or button", () => {
    const host = mount(listRow({ title: "Summer", subtitle: "Yours" }));
    expect(shape(host)).toEqual(
      node({
        tag: "div",
        children: [
          node({
            tag: "div",
            children: [node({ tag: "span", children: titleAndSubtitle("Summer", "Yours") })],
          }),
        ],
      }),
    );
  });

  it("with trailing keeps the target and the trailing control as siblings", () => {
    const host = mount(
      listRow({
        title: "Summer",
        subtitle: "Yours",
        href: "/a",
        trailing: html`<button type="button">Photos</button>`,
      }),
    );
    expect(shape(host)).toEqual(
      node({
        tag: "div",
        children: [
          node({
            tag: "div",
            children: [
              node({
                tag: "a",
                attrs: { href: "/a" },
                children: titleAndSubtitle("Summer", "Yours"),
              }),
              node({ tag: "button", attrs: { type: "button" }, text: "Photos" }),
            ],
          }),
        ],
      }),
    );
  });

  it("draws the chevron only when asked, and hides it from screen readers", () => {
    const host = mount(listRow({ title: "Help", subtitle: "", href: "/h", chevron: true }));
    expect(shape(host)).toEqual(
      node({
        tag: "div",
        children: [
          node({
            tag: "a",
            attrs: { href: "/h" },
            children: [
              node({ tag: "span", children: titleAndSubtitle("Help", "") }),
              node({ tag: "span", attrs: { "aria-hidden": "true" }, text: "›" }),
            ],
          }),
        ],
      }),
    );
  });

  it("uses the warning classes for the warning tone and the muted class by default", () => {
    const warn = mount(listRow({ title: "Ask", subtitle: "Waiting", href: "/w", tone: "warning" }));
    expect(Array.from(warn.querySelector("a > span")?.lastElementChild?.classList ?? [])).toEqual([
      "mt-0.5",
      "block",
      "text-xs",
      "font-semibold",
      "text-warn-fg",
    ]);
    const neutral = mount(listRow({ title: "Album", subtitle: "Yours", href: "/n" }));
    expect(
      Array.from(neutral.querySelector("a > span")?.lastElementChild?.classList ?? []),
    ).toEqual(["mt-0.5", "block", "text-xs", "text-muted"]);
  });
});
