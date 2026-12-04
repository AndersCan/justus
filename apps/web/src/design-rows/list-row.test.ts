// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { html, render } from "lit-html";
import { listRow } from "#design/components/list-row.ts";

function mount(template: ReturnType<typeof listRow>): HTMLElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

const trailing = html`<button type="button">Photos</button>`;

describe("listRow with trailing", () => {
  it("with neither href nor onClick draws no link and keeps the trailing control", () => {
    const host = mount(listRow({ title: "Summer", subtitle: "Yours", trailing }));
    expect(host.querySelector("a")).toBeNull();
    const buttons = host.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("Photos");
  });

  it("with href, trailing and chevron keeps the link's label and the chevron beside the controls", () => {
    const host = mount(
      listRow({
        title: "Summer",
        subtitle: "Yours",
        href: "#",
        label: "Open Summer",
        trailing,
        chevron: true,
      }),
    );
    expect({
      link: host.querySelector("a")?.getAttribute("aria-label"),
      linkText: host.querySelector("a")?.textContent,
      controls: host.querySelector("button")?.textContent,
      chevron: host.textContent?.includes("›"),
    }).toEqual({ link: "Open Summer", linkText: "SummerYours", controls: "Photos", chevron: true });
  });
});
