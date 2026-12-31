// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { copy } from "../copy/copy";

const BEN = "b".repeat(64);
const SAM = "a".repeat(64);

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => {
  const any = (): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => (key === "then" ? undefined : any()),
      apply: () => Promise.resolve([null, {}]),
    });
  const ben = { identity: BEN, name: "Ben" };
  const sam = { identity: SAM, name: "Sam" };
  const blocks = { list: async () => [null, { blocked: [{ ...ben, at: 1 }] }] };
  const friends = {
    list: async () => [null, { friends: [sam] }],
    ownWords: () => Promise.resolve([undefined, undefined]),
  };
  return {
    gateway: new Proxy(
      {},
      { get: (_t, key) => (key === "blocks" ? blocks : key === "friends" ? friends : any()) },
    ),
  };
});

test("Settings has no friends list, and blocked people are still listed with Unblock", async () => {
  const { settingsView } = await import("./settings");
  const { blocksActor } = await import("../machines/blocks-machine");
  const host = document.createElement("div");
  document.body.append(host);
  render(settingsView(), host);
  await blocksActor.settled();
  await vi.waitFor(() => expect(host.querySelector("[data-blocked-people]")).not.toBeNull());
  expect(host.querySelector("[data-friend-open], [data-add-friend]")).toBeNull();
  expect(
    host.querySelector(
      `[data-blocked-people] button[aria-label="${copy("settings_blocked.unblock_label", { name: "Ben" })}"]`,
    ),
  ).not.toBeNull();
});
