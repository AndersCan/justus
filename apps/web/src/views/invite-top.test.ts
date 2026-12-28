// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import { linkEndText } from "../utils/time";
import { inviteTopPart } from "./invite-top";

const now = Date.UTC(2026, 11, 27, 10, 0);
const endsAt = now + 2 * 60 * 60 * 1000;
const sentBefore = now + 60 * 60 * 1000;

function mount(top: Parameters<typeof inviteTopPart>[0]) {
  const div = document.createElement("div");
  render(inviteTopPart(top, { now }), div);
  return div;
}

describe("inviteTopPart", () => {
  test("nothingSent shows the three steps in order in an ol", () => {
    const div = mount({ kind: "nothingSent" });
    expect(div.querySelector("ol")?.getAttribute("data-invite-top")).toBe("nothingSent");
    const texts = [...div.querySelectorAll("ol > li > span:not([aria-hidden])")].map(
      (span) => span.textContent,
    );
    expect(texts).toEqual([
      copy("invite.step_send"),
      copy("invite.step_join"),
      copy("invite.step_accept"),
    ]);
    const badges = [...div.querySelectorAll("ol > li > span[aria-hidden]")].map(
      (span) => span.textContent,
    );
    expect(badges).toEqual(["1", "2", "3"]);
  });

  test("live shows when it works until, with its time", () => {
    const div = mount({ kind: "live", endsAt });
    const root = div.querySelector("[data-invite-top]");
    expect(root?.getAttribute("data-invite-top")).toBe("live");
    expect(div.textContent).toContain(
      copy("invite.works_until", { end: linkEndText(endsAt, now) }),
    );
    expect(div.textContent).toContain(copy("invite.nobody_sees_until"));
  });

  test("live with sentBefore shows the status line with that time", () => {
    const div = mount({ kind: "live", endsAt, sentBefore });
    const status = div.querySelector('[role="status"]');
    expect(status?.textContent).toContain(
      copy("invite.sent_before_stops", { end: linkEndText(sentBefore, now) }),
    );
  });

  test("live without sentBefore has no status line", () => {
    const div = mount({ kind: "live", endsAt });
    expect(div.querySelector('[role="status"]')).toBeNull();
  });

  test("turnedOff says the link is off, in a status", () => {
    const div = mount({ kind: "turnedOff" });
    expect(div.querySelector("[data-invite-top]")?.getAttribute("data-invite-top")).toBe(
      "turnedOff",
    );
    expect(div.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      copy("invite.link_is_off"),
    );
    expect(div.textContent).toContain(copy("invite.you_turned_off_the_link"));
  });

  test("ranOut says the link ran out, with its time", () => {
    const div = mount({ kind: "ranOut", endsAt });
    expect(div.querySelector("[data-invite-top]")?.getAttribute("data-invite-top")).toBe("ranOut");
    expect(div.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      copy("invite.link_is_off"),
    );
    expect(div.querySelector("p.text-muted")?.textContent?.trim()).toBe(
      copy("invite.link_ran_out", { end: linkEndText(endsAt, now) }),
    );
  });

  test("dots are aria-hidden", () => {
    const div = mount({ kind: "live", endsAt });
    const dot = div.querySelector("span.rounded-full");
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
  });
});
