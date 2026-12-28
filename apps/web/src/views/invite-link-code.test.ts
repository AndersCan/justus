// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import type { inviteSheet as InviteSheet } from "./invite-sheet";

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

const END = Date.now() + 86_400_000;
const folder = (id: string, code: string, live = false) =>
  ({
    id,
    name: `Album ${id}`,
    role: "creator",
    invite: { code, owner: "o", ...(live ? { links: [{ madeAt: Date.now(), endsAt: END }] } : {}) },
  }) as unknown as FolderSummary;

let inviteSheet: typeof InviteSheet;
let copyInviteLink: typeof import("./invite").copyInviteLink;
let inviteLink: typeof import("../machines/sharing/invite-link").inviteLink;
let actor: typeof import("../machines/sharing/invite-link").inviteLinkActor;

beforeEach(async () => {
  vi.resetModules();
  mock.toast.mockReset();
  mock.saveInviteLink.mockReset();
  mock.saveInviteLink.mockResolvedValue([null, { ok: true }]);
  ({ copyInviteLink } = await import("./invite"));
  ({ inviteSheet } = await import("./invite-sheet"));
  ({ inviteLink, inviteLinkActor: actor } = await import("../machines/sharing/invite-link"));
});

afterEach(() => document.body.replaceChildren());

const mount = (id: string, code: string, live = false) => {
  const host = document.createElement("div");
  document.body.append(host);
  render(
    inviteSheet(folder(id, code, live), {
      part: "link",
      myName: "Nils",
      memberIdentities: [],
      friends: {},
      requests: [],
      isAlone: true,
    }),
    host,
  );
  return host;
};

describe("invite card when the album's code is not the link's", () => {
  test("a made link whose code differs from the album's shows nothing sent and no link", async () => {
    inviteLink.createLink("f1", { code: "c" });
    await actor.settled();
    const host = mount("f1", "c2");
    expect(host.textContent).not.toContain("Link valid until");
    expect(host.querySelector('[data-invite-top="nothingSent"]')).not.toBeNull();
  });

  test("copying when the album's code is refused hands out no link for the old code", async () => {
    inviteLink.createLink("f1", { code: "c" });
    await actor.settled();
    inviteLink.turnOffLink("f2", "d");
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
