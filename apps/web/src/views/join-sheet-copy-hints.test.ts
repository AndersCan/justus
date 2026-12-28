// @vitest-environment happy-dom
import { describe, expect, test } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import type { RequestStep } from "../machines/sharing/join-request-machine";
import { renderJoinSheet } from "./join-sheet";

const invite = {
  code: "a".repeat(64),
  owner: "b".repeat(64),
  album: "Spain 2026",
  ownerName: "Nils",
};
const nothing = () => {};
const actions = {
  closeStoppedLink: nothing,
  notNow: nothing,
  askToJoin: nothing,
  cancelRequest: nothing,
  closeWaiting: nothing,
  dismissDecline: nothing,
  askAgain: nothing,
};

function draw(step: RequestStep) {
  const div = document.createElement("div");
  render(
    renderJoinSheet({ state: "waitingToJoin", invite: { ...invite, step }, error: "" }, actions),
    div,
  );
  return div;
}

describe("waiting dialog copy hints", () => {
  test("the waiting dialog keeps the open-until line and drops the time-limit and close lines", () => {
    const text = draw("adminToAccept").textContent ?? "";
    expect(text).toContain(
      copy("invite.keep_justus_open_until_accepts", { owner: invite.ownerName }),
    );
    expect(text).not.toContain("Close keeps your request");
    expect(text).not.toContain("no time limit");
  });

  test("the update dialog shows neither line", () => {
    const text = draw("youToUpdate").textContent ?? "";
    expect(text).not.toContain("Close keeps your request");
    expect(text).not.toContain("no time limit");
  });
});
