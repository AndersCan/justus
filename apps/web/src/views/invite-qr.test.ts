// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { qrCodePart } from "./invite-qr";

const link = "https://example.test/invite/abc";

function mount(options: Parameters<typeof qrCodePart>[0]) {
  const div = document.createElement("div");
  render(qrCodePart(options), div);
  return div;
}

describe("qrCodePart", () => {
  test("a link shows an svg with role img and its label", () => {
    const div = mount({ link, hasComputer: true });
    const svg = div.querySelector("svg");
    expect(svg?.getAttribute("role")).toBe("img");
    expect(svg?.getAttribute("aria-label")).toBe(copy("invite.qr_code_for_the_invite"));
    expect(svg?.querySelector("path")?.getAttribute("fill")).toBe("#000");
    expect(div.querySelector("[aria-busy]")).toBeNull();
  });

  test("no link shows an aria-busy box and no svg", () => {
    const div = mount({ link: undefined, hasComputer: true });
    expect(div.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(div.querySelector("svg")).toBeNull();
  });

  test("without a computer, says both need Justus open", () => {
    const div = mount({ link, hasComputer: false });
    expect(div.textContent).toContain(copy("invite.you_both_need_justus_open"));
    expect(div.textContent).toContain("You both need Justus open.");
  });

  test("with a computer, leaves the Justus-open line out", () => {
    const div = mount({ link, hasComputer: true });
    expect(div.textContent).toContain(copy("invite.they_scan_this_with_their"));
    expect(div.textContent).not.toContain(copy("invite.you_both_need_justus_open"));
    expect(div.textContent).not.toContain("You both need Justus open.");
  });
});
