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
const nothing = () => {};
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

describe("waiting dialog copy hints", () => {
  test("the waiting dialog says Close keeps the request and Cancel request removes it", () => {
    const text = draw("waitingForAdminToAccept").textContent ?? "";
    expect(text).toContain(copy("invite.close_keeps_request"));
    expect(text).toContain("Close keeps your request. Cancel request removes it.");
  });

  test("the waiting dialog says the request has no time limit", () => {
    const text = draw("waitingForAdminToAccept").textContent ?? "";
    expect(text).toContain(copy("invite.request_has_no_time_limit", { owner: invite.ownerName }));
  });

  test("the close and time limit lines are not shown while the update is still needed", () => {
    const text = draw("waitingForYouToUpdate").textContent ?? "";
    expect(text).not.toContain(copy("invite.close_keeps_request"));
    expect(text).not.toContain(
      copy("invite.request_has_no_time_limit", { owner: invite.ownerName }),
    );
  });
});
