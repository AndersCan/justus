// @vitest-environment happy-dom
import { render } from "lit-html";
import { expect, test, vi } from "vite-plus/test";

const SAM = "a".repeat(64);
vi.mock("../gateway", () => {
  const any = (): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => (key === "then" ? undefined : any()),
      apply: () => Promise.resolve([null, {}]),
    });
  const friends = {
    list: vi.fn(async () => [null, { friends: [{ identity: SAM, name: "Sam" }] }]),
    words: vi.fn(async () => [
      null,
      {
        words: {
          theirs: "early steel produce clap ocean lamp",
          yours: "maple river stone goat unit zoo",
        },
      },
    ]),
    ownWords: vi.fn(async () => [null, { words: "maple river stone goat unit zoo" }]),
    met: vi.fn(async () => [null, { identities: [] }]),
    add: vi.fn(),
    remove: vi.fn(),
  };
  return { gateway: new Proxy({}, { get: (_t, k) => (k === "friends" ? friends : any()) }) };
});

test("Settings page: tapping a friend opens the sheet with the words", async () => {
  const { settingsView } = await import("./settings");
  const { friendsActor } = await import("../machines/friends-machine");
  await friendsActor.settled();
  const host = document.createElement("div");
  document.body.append(host);
  render(settingsView(), host);
  await vi.waitFor(() => expect(host.querySelector("[data-friend-open]")).not.toBeNull());
  host.querySelector<HTMLButtonElement>("[data-friend-open]")!.click();
  await vi.waitFor(() =>
    expect(host.querySelector("[data-friend-words]")?.textContent).toBe(
      "early steel produce clap ocean lamp",
    ),
  );
});

test("Settings: the Profile card shows this phone's ID and what it is for", async () => {
  const { settingsView } = await import("./settings");
  const { copy } = await import("../copy/copy");
  const host = document.createElement("div");
  document.body.append(host);
  render(settingsView(), host);
  await vi.waitFor(() => expect(host.querySelector("[data-own-id]")).not.toBeNull());
  const lines = [...(host.querySelector("[data-own-id]")?.children ?? [])];
  expect(lines.map((line) => line.textContent?.trim())).toEqual([
    copy("settings.your_id"),
    "maple river stone goat unit zoo",
    copy("settings.your_id_is_for"),
  ]);
});

test("Settings: the Help row links to the help page and shows a chevron", async () => {
  const { settingsView } = await import("./settings");
  const { friendsActor } = await import("../machines/friends-machine");
  await friendsActor.settled();
  const host = document.createElement("div");
  render(settingsView(), host);
  await vi.waitFor(() => expect(host.querySelector("a[href='/help']")).not.toBeNull());
  expect(host.querySelector("a[href='/help']")?.textContent).toContain("›");
});
