// @vitest-environment happy-dom
import type { SyncStatus } from "@justus/core";
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";

const BEN = "b".repeat(64);

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => {
  const ben = { identity: "b".repeat(64), name: "Ben" };
  /** Any other call to the backend: no answer comes. */
  const silent: unknown = new Proxy(() => new Promise(() => {}), {
    get: (_target, name) => (name === "then" ? undefined : silent),
  });
  const answers: Record<string, unknown> = {
    blocks: {
      list: async () => [null, { blocked: [{ ...ben, at: 1 }] }],
      remove: async () => [null, { removed: true }],
    },
    friends: new Proxy(
      { list: async () => [null, { friends: [ben] }] },
      { get: (target, name) => (name === "list" ? target.list : silent) },
    ),
  };
  const gateway = new Proxy(answers, {
    get: (target, name) => target[String(name)] ?? silent,
  });
  return { gateway };
});

const { albumView } = await import("./album");
const { blocks, blocksActor } = await import("../machines/blocks-machine");
const { friendsActor } = await import("../machines/friends-machine");
const { statusSeen, syncActor } = await import("../machines/sync-machine");
const { people } = await import("../machines/people-machine");

const status = {
  photos: 0,
  driveKey: "d",
  discoveryKey: "dk",
  members: [
    { key: "k0", name: "Me", admin: true, connected: true, color: 0 },
    { key: "k1", name: "Ben", admin: false, connected: true, identity: BEN, color: 1 },
  ],
  folder: { id: "f1", name: "Trip", role: "creator", shareKey: "s", driveKey: "d", members: 2 },
} as unknown as SyncStatus;

test("the row of somebody blocked says so in place of the dot, Friend and what they may do", async () => {
  await friendsActor.settled();
  await blocksActor.settled();
  syncActor.send(statusSeen.create({ status }));
  people.open();
  const host = document.createElement("div");
  render(albumView("f1"), host);
  const rowOfBen = () => host.querySelector("[data-member-key=k1]");
  expect(rowOfBen()?.querySelector("[data-row-blocked]")?.textContent).toBe("Blocked");
  expect(rowOfBen()?.innerHTML).not.toMatch(/Friend|Can add|connected/);
  blocks.unblock(BEN);
  await blocksActor.settled();
  expect(rowOfBen()?.querySelector("[data-row-blocked]")).toBeNull();
  expect(rowOfBen()?.innerHTML).toMatch(/connected[^]*Friend[^]*Can add photos/);
});
