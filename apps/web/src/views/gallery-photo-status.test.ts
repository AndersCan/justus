// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { render } from "lit-html";

vi.mock("./looked-at", () => ({ lookedAt: vi.fn(), flushLooked: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    list: vi.fn(),
    add: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    seen: {
      read: vi.fn(async () => [null, { seen: { version: 1, known: { f1: ["a"] } } }]),
      write: vi.fn(async () => [null, {}]),
    },
  },
}));

const { albumHeader } = await import("./gallery");
const { seenActor, seenReady } = await import("../machines/seen-machine");

const ada = { key: "ka", name: "Ada" };
const waiting = { key: "kb", name: "Ben", connected: true };
const photo = (id: string, waits: boolean) => ({
  id,
  name: id,
  folderId: "f1",
  url: "u",
  thumbUrl: "t",
  member: ada,
  holders: {
    kind: "inAlbum",
    here: true,
    previewHere: false,
    others: [],
    quiet: [],
    unsure: [],
    waiting: waits ? [waiting] : [],
    previews: [],
    former: [],
    left: [],
  },
});
const album = { id: "f1", name: "Trip", role: "member", members: 2 };
const status = {
  folder: { id: "f1" },
  members: [
    { key: "kb", name: "Ben", connected: true },
    { key: "ka", name: "Ada", connected: true },
  ],
};

const host = () => {
  const root = document.createElement("div");
  document.body.append(root);
  return root;
};
const draw = (root: HTMLElement, photos: object[], target = album) => {
  const page = { status, folders: [target], requests: [], photos, lastSync: Date.now() };
  render(albumHeader(page as never, target as never), root);
};
const ready = async () => {
  await seenActor.settled();
  expect(seenReady(seenActor.snapshot())).toBe("ready");
};

afterEach(() => document.body.replaceChildren());

describe("the album's status block", () => {
  it("is absent for a quiet album", async () => {
    await ready();
    const root = host();
    draw(root, []);
    expect(root.querySelector("[data-photo-status]")).toBeNull();
  });

  it("holds only the new-photos line when nothing is coming", async () => {
    await ready();
    const root = host();
    draw(root, [photo("n1", false)]);
    expect(root.querySelector("[data-photo-status] [data-new-photos-line]")).not.toBeNull();
    expect(root.querySelector("[data-photo-wait]")).toBeNull();
    expect(root.querySelector("[data-photo-status-gap]")).toBeNull();
  });

  it("keeps an empty slot where a row has shown, so the block does not shrink", async () => {
    await ready();
    const root = host();
    draw(root, [photo("n1", true)]);
    expect(root.querySelector("[data-photo-wait]")).not.toBeNull();
    draw(root, [photo("n1", false)]);
    const gap = root.querySelector("[data-photo-status-gap]");
    expect(gap?.getAttribute("aria-hidden")).toBe("true");
    expect(gap?.previousElementSibling).toBe(root.querySelector("[data-new-photos-line]"));
    expect(root.querySelector("[data-photo-wait]")).toBeNull();
  });

  it("keeps the new-photos line's slot when its photos are gone", async () => {
    await ready();
    const root = host();
    draw(root, [photo("n1", false)]);
    expect(root.querySelector("[data-new-photos-line]")).not.toBeNull();
    draw(root, []);
    expect(root.querySelector("[data-new-photos-line]")).toBeNull();
    expect(root.querySelectorAll("[data-photo-status] [data-photo-status-gap]")).toHaveLength(1);
  });

  it("forgets the rows of the album it showed before, in the same host", async () => {
    await ready();
    const root = host();
    draw(root, [photo("n1", true)]);
    draw(root, [photo("n1", false)]);
    expect(root.querySelector("[data-photo-status-gap]")).not.toBeNull();
    draw(root, [], { ...album, id: "f2", name: "Home" });
    expect(root.querySelector("[data-photo-status]")).toBeNull();
  });

  it("sits after the add row, under the Ask button", async () => {
    await ready();
    const root = host();
    const viewer = { ...album, role: "reader", invite: { owner: "Ada" } };
    const seeViewer = { ...status, members: [{ ...status.members[0], viewer: true }] };
    const page = {
      status: seeViewer,
      folders: [viewer],
      requests: [],
      photos: [photo("n1", false)],
    };
    render(albumHeader(page as never, viewer as never), root);
    const ask = root.querySelector("[data-ask-to-add]");
    const block = root.querySelector("[data-photo-status]");
    expect(ask).not.toBeNull();
    expect(block).not.toBeNull();
    expect(ask!.compareDocumentPosition(block!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
