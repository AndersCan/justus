// @vitest-environment happy-dom
import { html, render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";
import { copy } from "../copy/copy";

const BEN = "b".repeat(64);
const SAM = "a".repeat(64);

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => {
  const ben = { identity: "b".repeat(64), name: "Ben" };
  const sam = { identity: "a".repeat(64), name: "Sam" };
  return {
    gateway: {
      blocks: {
        add: async () => [null, { added: true }],
        list: async () => [null, { blocked: [{ ...ben, at: 1 }] }],
        remove: async () => [null, { removed: true }],
      },
      friends: { list: async () => [null, { friends: [ben, sam] }] },
    },
  };
});

const { blockedSection, friendsSection } = await import("./settings");
const { blocks, blocksActor } = await import("../machines/blocks-machine");
const { friendsActor } = await import("../machines/friends-machine");

test("a blocked friend is only under Blocked people, and back under Friends after Unblock", async () => {
  const host = document.createElement("div");
  render(html`${friendsSection()} ${blockedSection()}`, host);
  await friendsActor.settled();
  await blocksActor.settled();
  function listed(id: "settings_friends.remove_label" | "settings_blocked.unblock_label") {
    const names = { [BEN]: "Ben", [SAM]: "Sam" };
    return Object.values(names).filter((name) => {
      const label =
        id === "settings_friends.remove_label"
          ? copy("settings_friends.remove_label", { name })
          : copy("settings_blocked.unblock_label", { name });
      return host.querySelector(`button[aria-label="${label}"]`) !== null;
    });
  }
  expect(listed("settings_friends.remove_label")).toEqual(["Sam"]);
  expect(listed("settings_blocked.unblock_label")).toEqual(["Ben"]);
  // Every friend can be blocked, and they are friends still.
  blocks.block(SAM, "Sam");
  await blocksActor.settled();
  expect(listed("settings_friends.remove_label")).toEqual([]);
  expect(host.textContent).not.toContain(copy("settings_friends.empty"));
  blocks.unblock(SAM);
  await blocksActor.settled();
  blocks.unblock(BEN);
  await blocksActor.settled();
  expect(listed("settings_friends.remove_label")).toEqual(["Ben", "Sam"]);
  expect(listed("settings_blocked.unblock_label")).toEqual([]);
});
