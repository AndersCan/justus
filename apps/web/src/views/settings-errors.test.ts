// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { fatalErrorOf } from "../machines/actor-utils";
import { hidesLoadFailure } from "./settings";

const hoisted = vi.hoisted(() => ({
  gateway: {
    folders: vi.fn(),
    setName: vi.fn(),
    status: vi.fn(),
    pictures: vi.fn(),
  },
}));
vi.mock("../gateway", async (importOriginal) => ({
  gateway: { ...(await importOriginal<typeof import("../gateway")>()).gateway, ...hoisted.gateway },
}));

const ok = [null, { folders: [], archived: [], deleted: [], activeId: "" }];
const failed = [new Error("offline"), undefined];

let mounted: HTMLElement[] = [];

/** Each test gets fresh actors, so a name or an error from one test cannot leak into the next. */
interface MountOptions {
  userName?: string;
  folders?: unknown;
  status?: unknown;
}

async function mountSettings(options: MountOptions) {
  vi.resetModules();
  const { render } = await import("lit-html");
  const { settingsView } = await import("./settings");
  const { foldersActor, folders, nameSeen } = await import("../machines/folders-machine");
  const { sync } = await import("../machines/sync-machine");
  const { pictures } = await import("../machines/pictures-machine");
  hoisted.gateway.folders.mockResolvedValue(options.folders ?? ok);
  hoisted.gateway.setName.mockResolvedValue(failed);
  hoisted.gateway.status.mockResolvedValue(options.status ?? [null, {}]);
  hoisted.gateway.pictures.mockResolvedValue([undefined, { own: "pic.png", people: [] }]);
  if (options.userName !== undefined)
    foldersActor.send(nameSeen.create({ name: options.userName }));
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(host);
  render(settingsView(), host);
  return { host, folders, sync, pictures };
}

function alerts(host: HTMLElement) {
  return host.querySelectorAll('[role="alert"]');
}

async function settled(host: HTMLElement) {
  await vi.waitFor(() => expect(host.querySelector(".max-w-2xl")).not.toBeNull());
}

afterEach(() => {
  for (const host of mounted.splice(0)) host.remove();
  hoisted.gateway.folders.mockReset();
  hoisted.gateway.setName.mockReset();
  hoisted.gateway.status.mockReset();
  hoisted.gateway.pictures.mockReset();
});

beforeEach(() => {
  mounted = [];
});

test("a failed album list is not shown once the name is known", async () => {
  const { host, folders } = await mountSettings({ userName: "Ben", folders: failed });
  await settled(host);
  folders.refresh();
  const { foldersActor } = await import("../machines/folders-machine");
  await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("couldNotLoadAlbums"));
  await vi.waitFor(() => expect(alerts(host)).toHaveLength(0));
});

test("a failed album list keeps its banner while the name is unknown", async () => {
  const { host, folders } = await mountSettings({ folders: failed });
  await settled(host);
  folders.refresh();
  const { foldersActor } = await import("../machines/folders-machine");
  await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("couldNotLoadAlbums"));
  await vi.waitFor(() => expect(alerts(host)).toHaveLength(1));
});

test("a failed sharing check is not shown once the name is known", async () => {
  const { host, sync } = await mountSettings({ userName: "Ben", status: failed });
  await settled(host);
  sync.refresh();
  const { syncActor } = await import("../machines/sync-machine");
  await vi.waitFor(() => expect(syncActor.snapshot().path[0]).toBe("couldNotCheckAlbum"));
  await vi.waitFor(() => expect(alerts(host)).toHaveLength(0));
});

test("a fatal error keeps the banner even with a known name", () => {
  const input = { loadFailed: true, userName: "Ben", renameFailed: false };
  expect({
    fatal: hidesLoadFailure({ ...input, fatal: true }),
    notFatal: hidesLoadFailure({ ...input, fatal: false }),
  }).toEqual({ fatal: false, notFatal: true });
});

test("a failed rename is still shown", async () => {
  const { host, folders } = await mountSettings({ userName: "Ben" });
  await settled(host);
  const { foldersActor } = await import("../machines/folders-machine");
  folders.refresh();
  await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("showingAlbums"));
  folders.rename("Bo");
  await vi.waitFor(() => expect(foldersActor.snapshot().path[0]).toBe("couldNotSaveName"));
  await vi.waitFor(() => expect(alerts(host)).toHaveLength(1));
});

test("Remove sits in an overflow menu, apart from Change picture", async () => {
  const { host, pictures } = await mountSettings({ userName: "Ben" });
  await settled(host);
  await pictures.load();
  await vi.waitFor(() => expect(host.textContent).toContain("Remove picture"));
  const menu = host.querySelector("wa-dropdown") ?? undefined;
  const removeItem = [...host.querySelectorAll("wa-dropdown-item")].find(
    (entry) => entry.textContent?.trim() === "Remove picture",
  );
  const change = host.querySelector("label.ui-btn-ghost, button.ui-btn-ghost") ?? undefined;
  const shown = menu !== undefined && removeItem !== undefined && change !== undefined;
  if (!shown) throw new Error("Remove or Change picture is not shown");
  expect({
    removeInMenu: menu.contains(removeItem),
    changeOutsideMenu: !menu.contains(change),
  }).toEqual({ removeInMenu: true, changeOutsideMenu: true });
});

test("a fatal error keeps the banner in the DOM even with a known name", async () => {
  // A throwing getter makes the list reply fail inside the machine, which is a fatal error.
  const broken = {
    get folders() {
      return [];
    },
    get asks() {
      throw new Error("boom");
    },
  };
  const { host, folders } = await mountSettings({ userName: "Ben", folders: [null, broken] });
  await settled(host);
  folders.refresh();
  const { foldersActor } = await import("../machines/folders-machine");
  await vi.waitFor(() =>
    expect(fatalErrorOf(foldersActor.snapshot())).toEqual({
      message: expect.stringContaining("boom"),
    }),
  );
  await vi.waitFor(() => expect(alerts(host)).toHaveLength(1));
});

test("a failed sharing check keeps its banner while the name is unknown", async () => {
  const { host, sync } = await mountSettings({ status: failed });
  await settled(host);
  sync.refresh();
  const { syncActor } = await import("../machines/sync-machine");
  await vi.waitFor(() => expect(syncActor.snapshot().path[0]).toBe("couldNotCheckAlbum"));
  await vi.waitFor(() => expect(alerts(host)).toHaveLength(1));
});
