// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import type { JoinView } from "../machines/sharing/join-request";
import { renderJoinSheet } from "./join-sheet";

const invite = {
  code: "a".repeat(64),
  owner: "b".repeat(64),
  album: "Spain 2026",
  ownerName: "Nils",
};
function nothing() {}
const actions = {
  dismissExpired: nothing,
  closeStoppedLink: nothing,
  notNow: nothing,
  askToJoin: nothing,
  cancelRequest: nothing,
  closeWaiting: nothing,
  dismissDecline: nothing,
  askAgain: nothing,
};

function draw(state: JoinView["state"]) {
  const div = document.createElement("div");
  render(renderJoinSheet({ state, invite, error: "" }, actions), div);
  return div;
}

describe("waiting dialog line order", () => {
  test("the close line comes after the no-time-limit line, as the join guide describes", () => {
    const text = draw("waitingForAdminToAccept").textContent ?? "";
    const keep = text.indexOf(copy("invite.keep_justus_open_until", { owner: invite.ownerName }));
    const noLimit = text.indexOf(
      copy("invite.request_has_no_time_limit", { owner: invite.ownerName }),
    );
    const close = text.indexOf(copy("invite.close_keeps_request"));
    expect(keep).toBeGreaterThanOrEqual(0);
    expect(noLimit).toBeGreaterThan(keep);
    expect(close).toBeGreaterThan(noLimit);
  });
});
