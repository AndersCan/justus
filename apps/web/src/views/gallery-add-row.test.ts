// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { AddVideo } from "../add-video/create-add-video";
import { useAddVideo } from "../add-video/current-add-video";
import { addVideoMachine } from "../machines/video/add-video-machine";
import { albumAddButtons, albumAddRow } from "./gallery";

vi.mock("../gateway", () => ({
  gateway: { list: vi.fn(), add: vi.fn(), upload: vi.fn(), remove: vi.fn() },
}));

const holiday = { id: "f1", name: "Holiday", role: "creator", members: 3 };
const trip = { id: "f2", name: "Trip", role: "creator", members: 3 };
const base = {
  done: 0,
  total: 1,
  added: 0,
  duplicates: 0,
  failed: [],
  running: false,
  folderId: "f1",
};
const rowFor = (album: typeof holiday, batch: object | null) => {
  const host = document.createElement("div");
  document.body.append(host);
  const page = { status: null, folders: [holiday, trip], requests: [], photos: [], batch };
  const buttons = albumAddButtons(page as never, album as never);
  render(html`${buttons}${albumAddRow(page as never, album as never)}`, host);
  return host;
};

function spokenIn(host: ParentNode) {
  return host.querySelector("[data-add-photos] .sr-only")?.textContent?.trim();
}
function addButtonText() {
  return spokenIn(rowFor(holiday, null));
}

afterEach(() => {
  document.body.replaceChildren();
  useAddVideo(undefined);
  vi.unstubAllGlobals();
});

describe("the Add button while the photo list reloads", () => {
  function isOff(page: object) {
    const host = document.createElement("div");
    render(albumAddButtons({ ...reloading, ...page } as never, holiday as never), host);
    return host.querySelector("[data-add-photos]")?.hasAttribute("disabled");
  }
  const reloading = {
    status: null,
    folders: [holiday],
    requests: [],
    photos: [],
    batch: null,
    busy: false,
    settled: false,
    canAdd: true,
  };

  test("it stays on, so it does not blink with every photo that arrives", () => {
    expect(isOff({})).toBe(false);
  });

  test("it is off while photos are being added, and when the list could not load", () => {
    expect(isOff({ batch: { ...base, running: true } })).toBe(true);
    expect(isOff({ canAdd: false })).toBe(true);
  });
});

describe("add row progress", () => {
  test("idle: the button shows Add and says what it adds, no progress", () => {
    const host = rowFor(holiday, null);
    const shown = host.querySelector("[data-add-photos] span[aria-hidden]");
    expect(shown?.textContent?.trim()).toBe("Add");
    expect(spokenIn(host)).toBe("Add photos");
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  });

  test("where videos can be added the button says both, in a browser and on a phone", () => {
    const never = () => new Promise<never>(() => {});
    const port = { check: never, shrink: never, save: never, cleanUp: never };
    useAddVideo({ actor: addVideoMachine.create({ port }) } as unknown as AddVideo);
    expect(addButtonText()).toBe("Add photos or videos");
    vi.stubGlobal("BareShell", true);
    expect(addButtonText()).toBe("Add photos or videos");
  });

  test("adding here: count, bar and leave line show for any size", () => {
    for (const total of [1, 36]) {
      const host = rowFor(holiday, { ...base, total, done: 11 % total, running: true });
      const shown = Math.min((11 % total) + 1, total);
      expect(host.textContent).toContain(`Adding ${shown} of ${total}…`);
      const bar = host.querySelector('[role="progressbar"]');
      expect(bar?.getAttribute("aria-valuemax")).toBe(String(total));
      expect(bar?.getAttribute("aria-valuenow")).toBe(String(11 % total));
      expect(host.textContent).toContain("Keep Justus open until it's done.");
    }
  });

  test("adding to another album: normal label, disabled, no progress", () => {
    const host = rowFor(trip, { ...base, total: 36, done: 11, running: true });
    const button = host.querySelector("wa-button");
    expect(button?.textContent).toContain("Add photos");
    expect(button?.hasAttribute("disabled")).toBe(true);
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
  });

  test("failures show their card in the row of that album only", () => {
    const failed = {
      ...base,
      total: 2,
      added: 1,
      failed: [{ source: { kind: "path", path: "/x.jpg", name: "x.jpg" } }],
    };
    const here = rowFor(holiday, failed);
    expect(here.querySelector('[role="alert"]')?.textContent).toContain("x.jpg");
    expect(rowFor(trip, failed).querySelector('[role="alert"]')).toBeNull();
  });
});
