// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";

const mock = vi.hoisted(() => ({ saveInviteLink: vi.fn(), toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    turnOffInvite: async () => [null, {}],
    saveInviteLink: mock.saveInviteLink,
    folders: async () => [null, { folders: [] }],
    requests: async () => [null, { requests: [] }],
    status: async () => [null, {}],
  },
}));
vi.mock("./toast", () => ({ toast: mock.toast }));

const LINE = "Cy was removed, so your old invite link stopped working. Copy a new one to send.";

const END = Date.now() + 86_400_000;
const folder = (id: string, code: string, live = false) =>
  ({
    id,
    name: `Album ${id}`,
    role: "creator",
    invite: { code, owner: "o", ...(live ? { links: [{ madeAt: Date.now(), endsAt: END }] } : {}) },
  }) as unknown as FolderSummary;

let invitePanel: typeof import("./invite").invitePanel;
let copyInviteLink: typeof import("./invite").copyInviteLink;
let inviteLink: typeof import("../machines/sharing/invite-link").inviteLink;
let actor: typeof import("../machines/sharing/invite-link").inviteLinkActor;

beforeEach(async () => {
  vi.resetModules();
  mock.toast.mockReset();
  mock.saveInviteLink.mockReset();
  mock.saveInviteLink.mockResolvedValue([null, { ok: true }]);
  ({ invitePanel, copyInviteLink } = await import("./invite"));
  ({ inviteLink, inviteLinkActor: actor } = await import("../machines/sharing/invite-link"));
});

afterEach(() => document.body.replaceChildren());

const mount = (id: string, code: string, live = false) => {
  const host = document.createElement("div");
  document.body.append(host);
  render(
    invitePanel(folder(id, code, live), "Nils", "Nils", false, () => {}),
    host,
  );
  return host;
};

function hasLine(host: HTMLElement) {
  return [...host.querySelectorAll("p")].some((e) => e.textContent?.includes(LINE));
}

describe("invite card after a removal", () => {
  test("the line replaces the rows, the picker stays; a new link clears the line", async () => {
    inviteLink.createLink("f1", "c");
    await actor.settled();
    expect(mount("f1", "c", true).textContent).toContain("Works until");
    inviteLink.linkReplaced("f1", "c", "Cy");
    await actor.settled();
    const f1 = mount("f1", "c2");
    expect(hasLine(f1)).toBe(true);
    expect(f1.textContent).not.toContain("Works until");
    expect(f1.querySelector("select")).not.toBeNull();
    expect(hasLine(mount("f2", "x"))).toBe(false);
    inviteLink.createLink("f1", "c2");
    await actor.settled();
    const again = mount("f1", "c2", true);
    expect(hasLine(again)).toBe(false);
    expect(again.textContent).toContain("Works until");
  });

  test("a removal with no link shown adds no line", async () => {
    inviteLink.linkReplaced("f1", "c", "Cy");
    await actor.settled();
    expect(hasLine(mount("f1", "c2"))).toBe(false);
  });

  test("a made link whose code differs from the album's shows the picker and no link", async () => {
    inviteLink.createLink("f1", "c");
    await actor.settled();
    const host = mount("f1", "c2");
    expect(host.textContent).not.toContain("Works until");
    expect(host.querySelector("select")).not.toBeNull();
  });

  test("copying when the album's code is refused hands out no link for the old code", async () => {
    inviteLink.createLink("f1", "c");
    await actor.settled();
    inviteLink.linkReplaced("f2", "d", "Cy");
    await actor.settled();
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await copyInviteLink(folder("f1", "d"), "Nils");
    expect(writeText).not.toHaveBeenCalled();
    expect(mock.toast).toHaveBeenCalledWith("Couldn't copy the invite link. Try again.");
  });
});

describe("copyInviteLink", () => {
  test("a failed save toasts that the link could not be copied", async () => {
    mock.saveInviteLink.mockResolvedValue([new Error("no"), null]);
    await copyInviteLink(folder("f1", "c"), "Nils");
    expect(mock.toast).toHaveBeenCalledWith("Couldn't copy the invite link. Try again.");
  });

  test("a refused clipboard toasts that the link could not be copied", async () => {
    vi.stubGlobal("navigator", {
      clipboard: {
        writeText: async () => {
          throw new Error("denied");
        },
      },
    });
    await copyInviteLink(folder("f1", "c"), "Nils");
    expect(mock.toast).toHaveBeenCalledWith("Couldn't copy the invite link. Try again.");
    vi.unstubAllGlobals();
  });

  test("a copied link toasts Invite link copied", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    await copyInviteLink(folder("f1", "c"), "Nils");
    expect(writeText).toHaveBeenCalledOnce();
    expect(mock.toast).toHaveBeenCalledWith("Invite link copied");
    vi.unstubAllGlobals();
  });
});
