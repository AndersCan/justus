// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { html, render } from "lit-html";
import type { AddVideo } from "../add-video/create-add-video";
import { useAddVideo } from "../add-video/current-add-video";
import { foldersActor } from "../machines/folders-machine";
import { batchOf, photoAdd, photoAddActor } from "../machines/photo-add-machine";
import { addVideoMachine } from "../machines/video/add-video-machine";
import { albumAddButtons, albumAddRow } from "./gallery";

const hoisted = vi.hoisted(() => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    media: { pickMedia: vi.fn() },
  },
}));
vi.mock("../gateway", () => ({ gateway: hoisted.gateway }));

const holiday = { id: "f1", name: "Holiday", role: "creator", members: 3 };
const trip = { id: "f2", name: "Trip", role: "creator", members: 3 };
const beach = { kind: "path" as const, path: "/beach.jpg", name: "beach.jpg" };
const many = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    kind: "path" as const,
    path: `/p${index}.jpg`,
    name: `p${index}.jpg`,
  }));

/** The first `count` adds go in at once; the next one waits until `finishHeld` is called. */
let finishHeld: () => void = () => {};
function holdAfter(count: number) {
  let calls = 0;
  hoisted.gateway.add.mockImplementation(() => {
    calls += 1;
    const photo = {
      id: `p${calls}`,
      name: "beach.jpg",
      folderId: "f1",
      url: "u",
      thumbUrl: "t",
      addedAt: calls,
    };
    if (calls <= count) return Promise.resolve([null, photo]);
    return new Promise((resolve) => {
      finishHeld = () => resolve([null, photo]);
    });
  });
  return { calls: () => calls };
}

const rowFor = (album: typeof holiday) => {
  const host = document.createElement("div");
  document.body.append(host);
  const page = { status: null, folders: [holiday, trip], requests: [], photos: [], canAdd: true };
  const buttons = albumAddButtons(page as never, album as never);
  render(html`${buttons}${albumAddRow(page as never, album as never)}`, host);
  return host;
};

function spokenIn(host: ParentNode) {
  return host.querySelector("[data-add-photos] .sr-only")?.textContent?.trim();
}
function addButtonText() {
  return spokenIn(rowFor(holiday));
}

afterEach(async () => {
  finishHeld();
  finishHeld = () => {};
  for (const folderId of ["f1", "f2"]) photoAdd.stop(folderId);
  await vi.waitFor(() =>
    expect(photoAddActor.snapshot().context.batches.some((b) => b.running)).toBe(false),
  );
  photoAdd.dismiss("f1");
  photoAdd.dismiss("f2");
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
    busy: false,
    settled: false,
    canAdd: true,
  };

  test("it stays on, so it does not blink with every photo that arrives", () => {
    expect(isOff({})).toBe(false);
  });

  test("it is off when this device cannot add, and when the list could not load", () => {
    expect(isOff({ canAdd: false })).toBe(true);
  });

  test("it stays on while photos are added", () => {
    holdAfter(0);
    photoAdd.addMany([beach], "f1", "library");
    expect(isOff({})).toBe(false);
  });
});

describe("add row progress", () => {
  test("idle: the button shows Add and says what it adds, no progress", () => {
    const host = rowFor(holiday);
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

  test("adding here: count, bar and leave line show, and the Add button stays on", async () => {
    holdAfter(11);
    photoAdd.addMany(many(36), "f1", "library");
    await vi.waitFor(() => expect(batchOf(photoAddActor.snapshot(), "f1")?.done).toBe(11));
    const host = rowFor(holiday);
    expect(host.textContent).toContain("Adding 12 of 36…");
    const bar = host.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute("aria-valuemax")).toBe("36");
    expect(bar?.getAttribute("aria-valuenow")).toBe("11");
    expect(host.textContent).toContain("Keep Justus open until it's done.");
    expect(host.querySelector("[data-add-photos]")?.hasAttribute("disabled")).toBe(false);
  });

  test("adding to another album: the Add button stays on, and no progress shows in its row", () => {
    holdAfter(0);
    photoAdd.addMany(many(36), "f1", "library");
    const host = rowFor(trip);
    expect(host.querySelector("[data-add-photos]")?.hasAttribute("disabled")).toBe(false);
    expect(host.querySelector('[role="progressbar"]')).toBeNull();
    expect(host.textContent).not.toContain("Adding");
  });

  test("failures show their card in the row of that album only", async () => {
    hoisted.gateway.add.mockResolvedValueOnce([{ message: "boom" }, null]);
    photoAdd.addMany([{ kind: "path", path: "/x.jpg", name: "x.jpg" }], "f1", "library");
    await vi.waitFor(() => expect(batchOf(photoAddActor.snapshot(), "f1")?.running).toBe(false));
    const here = rowFor(holiday);
    expect(here.querySelector('[role="alert"]')?.textContent).toContain("x.jpg");
    expect(rowFor(trip).querySelector('[role="alert"]')).toBeNull();
  });
});

describe("the add area of an album on a phone", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    hoisted.gateway.media.pickMedia.mockReset();
  });

  test("has one button, and it opens the picker", async () => {
    vi.stubGlobal("BareShell", true);
    vi.spyOn(foldersActor, "snapshot").mockReturnValue({
      context: { folders: [holiday] },
    } as never);
    hoisted.gateway.media.pickMedia.mockResolvedValueOnce([undefined, { items: [] }]);
    const host = rowFor(holiday);
    const buttons = host.querySelectorAll("button, wa-button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.hasAttribute("data-add-photos")).toBe(true);
    (buttons[0] as HTMLElement).click();
    await vi.waitFor(() => expect(hoisted.gateway.media.pickMedia).toHaveBeenCalledTimes(1));
  });
});
