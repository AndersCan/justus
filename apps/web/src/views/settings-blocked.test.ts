// @vitest-environment happy-dom
import { describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { blocksMachine, type BlocksPort } from "../machines/blocks-machine";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({ gateway: { blocks: {} } }));

const { blockedSection } = await import("./settings");

const BEN = "b".repeat(64);
const SAM = "a".repeat(64);

async function mount(blocked: { identity: string; name: string }[]) {
  const port = {
    list: vi.fn(async () => [null, { blocked: blocked.map((b) => ({ ...b, at: 1 })) }]),
    add: vi.fn(),
    remove: vi.fn(async () => [null, { removed: true }]),
  };
  const actor = blocksMachine.create({ port: port as unknown as BlocksPort });
  const unblock = vi.fn();
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(blockedSection(actor, unblock), host);
  await actor.settled();
  return { host, unblock };
}

describe("Settings › Blocked people", () => {
  test("is hidden when nobody is blocked", async () => {
    const { host } = await mount([]);
    expect(host.querySelector("section")).toBeNull();
    expect(host.textContent?.trim()).toBe("");
  });

  test("lists each blocked person by name, sorted, with a labelled Unblock", async () => {
    const { host } = await mount([
      { identity: BEN, name: "Ben B" },
      { identity: SAM, name: "Sam S" },
    ]);
    expect(host.querySelector("h2")?.textContent?.trim()).toBe("Blocked people");
    const names = [...host.querySelectorAll("li > span")].map((s) => s.textContent?.trim());
    expect(names).toEqual(["Ben B", "Sam S"]);
    expect(host.querySelector("button[aria-label='Unblock Ben B']")).not.toBeNull();
  });

  test("Unblock calls unblock with that person's identity", async () => {
    const { host, unblock } = await mount([{ identity: BEN, name: "Ben B" }]);
    host.querySelector<HTMLButtonElement>("button[aria-label='Unblock Ben B']")!.click();
    expect(unblock).toHaveBeenCalledWith(BEN);
  });
});
