// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    lock: { status: vi.fn(), setEnabled: vi.fn() },
    setName: vi.fn(),
    folders: vi.fn(),
    createFolder: vi.fn(),
  },
}));

vi.mock("../machines/folders-machine", async (importOriginal) => {
  const real = await importOriginal<typeof import("../machines/folders-machine")>();
  return { ...real, foldersViewModel: vi.fn(real.foldersViewModel) };
});

import { buildInviteLink } from "../utils/invite-link";
import { gateway } from "../gateway";
import { folders, foldersActor, foldersViewModel } from "../machines/folders-machine";
import { chooseStep } from "./welcome";

const link = buildInviteLink({
  code: "a".repeat(64),
  owner: "b".repeat(64),
  album: "Trip",
  ownerName: "Nils",
});

interface NeedOptions {
  root: ParentNode;
  selector: string;
}

function need<T extends Element>(options: NeedOptions): T {
  const found = options.root.querySelector<T>(options.selector);
  if (!found) throw new Error(`no element for ${options.selector}`);
  return found;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Start sharing screen", () => {
  test("Paste is primary on first paint; a typed name moves it to Create, an invite to Ask to join", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(chooseStep(), host);
    const create = host.querySelector("[data-create-album]")!;
    const next = host.querySelector("[data-join-continue]")!;
    const paste = host.querySelector("button[aria-label='Paste from clipboard']")!;
    const name = host.querySelector<HTMLInputElement>("[data-album-name]")!;
    expect(create.getAttribute("variant")).toBe("neutral");
    expect(create.getAttribute("appearance")).toBe("outlined");
    expect(paste.className).toContain("ui-btn-primary");
    expect(next.className).toContain("ui-btn-ghost");
    name.value = "Summer";
    name.dispatchEvent(new Event("input"));
    expect(create.getAttribute("variant")).toBe("brand");
    expect(create.hasAttribute("appearance")).toBe(false);
    expect(paste.className).toContain("ui-btn-ghost");
    name.value = "";
    name.dispatchEvent(new Event("input"));
    expect(paste.className).toContain("ui-btn-primary");
    expect(create.getAttribute("variant")).toBe("neutral");
    vi.stubGlobal("navigator", { clipboard: { readText: async () => link } });
    host.querySelector<HTMLButtonElement>("button[aria-label='Paste from clipboard']")!.click();
    await vi.waitFor(() => expect(next.className).toContain("ui-btn-primary"));
    expect(next.className).not.toContain("ui-btn-ghost");
    expect(create.getAttribute("variant")).toBe("neutral");
    expect(create.getAttribute("appearance")).toBe("outlined");
  });

  test("an invite beats a typed album name; a blank name leaves Paste primary", () => {
    const host = document.createElement("div");
    document.body.append(host);
    render(chooseStep(), host);
    const create = need<HTMLElement>({ root: host, selector: "[data-create-album]" });
    const next = need<HTMLElement>({ root: host, selector: "[data-join-continue]" });
    const paste = need<HTMLElement>({ root: host, selector: "[data-paste]" });
    const name = need<HTMLInputElement>({ root: host, selector: "[data-album-name]" });
    const box = need<HTMLInputElement>({ root: host, selector: "[data-join-input]" });
    name.value = "   ";
    name.dispatchEvent(new Event("input"));
    expect(paste.classList.contains("ui-btn-primary")).toBe(true);
    expect(create.getAttribute("variant")).toBe("neutral");
    name.value = "Summer";
    name.dispatchEvent(new Event("input"));
    box.value = link;
    box.dispatchEvent(new Event("input"));
    expect(next.classList.contains("ui-btn-primary")).toBe(true);
    expect(paste.classList.contains("ui-btn-ghost")).toBe(true);
    expect(create.getAttribute("variant")).toBe("neutral");
    expect(create.getAttribute("appearance")).toBe("outlined");
  });

  test("a failed albums load shows a banner with Retry and no red line under Create", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    vi.mocked(gateway.folders).mockResolvedValueOnce([
      new Error("WebSocket replaced by another page holding the session"),
      null,
    ] as never);
    folders.refresh();
    render(chooseStep(), host);
    await vi.waitFor(() => expect(host.querySelectorAll(".ui-error-banner")).toHaveLength(1));
    const banner = host.querySelector(".ui-error-banner")!;
    expect(banner.textContent).toContain("Couldn't load your albums. Try again.");
    expect(host.querySelector(".text-danger-fg")).toBeNull();
    expect(host.querySelector("[data-create-album]")!.hasAttribute("disabled")).toBe(true);
    vi.mocked(gateway.folders).mockResolvedValueOnce([
      null,
      { folders: [], asks: [], offers: [] },
    ] as never);
    banner.querySelector<HTMLButtonElement>(".ui-error-banner-action")!.click();
    await vi.waitFor(() => expect(host.querySelector(".ui-error-banner")).toBeNull());
    expect(host.querySelector("[data-create-album]")!.hasAttribute("disabled")).toBe(false);
  });

  test("a failed Create shows its error under Create and none above the form", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    vi.mocked(gateway.folders).mockResolvedValueOnce([
      null,
      { folders: [], asks: [], offers: [] },
    ] as never);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    vi.mocked(gateway.createFolder).mockResolvedValueOnce([new Error("disk full"), null] as never);
    render(chooseStep(), host);
    folders.create("Trip");
    await vi.waitFor(() => expect(host.querySelectorAll(".ui-error-banner")).toHaveLength(1));
    const underCreate = host.querySelector("[data-create-album] ~ .ui-error-banner");
    expect(underCreate?.textContent).toContain("This phone is out of space.");
  });

  test("a failed name save elsewhere leaves no red line under Create", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    vi.mocked(gateway.folders).mockResolvedValueOnce([
      null,
      { folders: [], asks: [], offers: [] },
    ] as never);
    folders.refresh();
    await vi.waitFor(() => expect(folders.state()).toBe("showingAlbums"));
    vi.mocked(gateway.setName).mockResolvedValueOnce([new Error("disk full"), null] as never);
    folders.rename("Robin");
    await vi.waitFor(() => expect(folders.state()).toBe("couldNotSaveName"));
    render(chooseStep(), host);
    expect(host.querySelector(".text-danger-fg")).toBeNull();
    expect(host.querySelector(".ui-error-banner")).toBeNull();
  });

  test("a dead albums actor shows the banner with Reload and no Retry", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const vm = foldersViewModel(foldersActor.snapshot());
    vi.mocked(foldersViewModel).mockReturnValue({
      ...vm,
      fatal: true,
      error: "Internal error (throw): boom",
    });
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    render(chooseStep(), host);
    vi.mocked(foldersViewModel).mockRestore();
    const actions = [...host.querySelectorAll<HTMLButtonElement>(".ui-error-banner-action")];
    expect(actions.map((b) => b.textContent!.trim())).toEqual(["Reload app"]);
    actions[0]!.click();
    expect(reload).toHaveBeenCalledOnce();
  });
});
