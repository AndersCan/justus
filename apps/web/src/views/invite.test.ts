// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import type { FolderSummary } from "@justus/core";
import { copy } from "../copy/copy";
import { linkEndText } from "../utils/time";
import { gateway } from "../gateway";
import { inviteLink, inviteLinkActor, inviteLinkViewOf } from "../machines/sharing/invite-link";
import {
  checkCodeLine,
  friendNamesLine,
  inviteRow,
  invitePanel,
  joinSheet,
  pendingCard,
  waitingLine,
} from "./invite";

vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: async () => [null, { friends: [] }] },
    turnOffInvite: vi.fn(() => new Promise(() => {})),
    saveInviteLink: vi.fn(async () => [null, { ok: true }]),
    clearDeclinedFriend: vi.fn(async () => [null, { ok: true }]),
  },
}));

const asksHolder = vi.hoisted(() => ({
  asks: [] as {
    code: string;
    checkCode?: string;
    closed?: boolean;
    status?: string;
    declinedEarlier?: boolean;
  }[],
}));

vi.mock("@mantaq/lit", async (orig) => ({
  ...(await orig<object>()),
  watch: (actor: { snapshot(): unknown }, fn: (s: unknown) => unknown) => fn(actor.snapshot()),
}));
vi.mock("../machines/folders-machine", async (orig) => ({
  ...(await orig<object>()),
  foldersActor: {
    snapshot: () => ({ context: { asks: asksHolder.asks } }),
    on: () => () => {},
  },
}));
vi.mock("../machines/sharing/join-request", async (orig) => ({
  ...(await orig<object>()),
  joinActor: { snapshot: () => ({}) },
  joinViewOf: () => ({
    state: "waitingForAdminToAccept",
    invite: { code: "c1", album: "Lisbon", ownerName: "Anna" },
    error: "",
  }),
}));

const LINE = "Send it in any chat. They need Justus installed.";

const folder = (role: string) =>
  ({
    id: "f1",
    name: "Lisbon trip",
    role,
    invite: { code: "c", owner: "o" },
  }) as unknown as FolderSummary;

const mount = (role: string) => {
  const host = document.createElement("div");
  document.body.append(host);
  render(
    invitePanel(folder(role), "Nils", "Nils", false, () => {}),
    host,
  );
  return host;
};

const copyButton = (host: HTMLElement) =>
  [...host.querySelectorAll("button")].find((b) =>
    /^(Copy invite link|Copy invite link|Copied ✓)$/.test(b.textContent?.trim() ?? ""),
  );

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("invite row", () => {
  const mountRow = (role: string, withInvite = true) => {
    const host = document.createElement("div");
    document.body.append(host);
    const f = { ...folder(role), ...(withInvite ? {} : { invite: undefined }) } as FolderSummary;
    render(inviteRow(f, "Nils"), host);
    return host;
  };
  const labels = (host: HTMLElement) =>
    [...host.querySelectorAll("button")].map((b) => b.textContent?.trim());

  test("the Admin gets the Copy button on the web", () => {
    expect(labels(mountRow("creator"))).toEqual(["Copy invite link"]);
  });

  test("the Admin gets Send and Copy where the app can share", () => {
    vi.stubGlobal("navigator", { ...navigator, share: vi.fn() });
    expect(labels(mountRow("creator"))).toEqual(["Send invite link", "Copy invite link"]);
  });

  test("Copy fills the empty hint, then empties it", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true,
    });
    const host = mountRow("creator");
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copyButton(host)!.textContent).toBe("Copied ✓");
    const { expiresAt } = inviteLinkViewOf(inviteLinkActor.snapshot());
    expect(
      host.querySelector('[data-invite-hint] [data-copy-id="invite.copied_works_until"]')
        ?.textContent,
    ).toBe(copy("invite.copied_works_until", { end: linkEndText(expiresAt!) }));
    await vi.advanceTimersByTimeAsync(7000);
    expect(copyButton(host)!.textContent!.trim()).toBe("Copy invite link");
    expect(host.querySelector("[data-invite-hint]")?.textContent?.trim()).toBe("");
    expect(host.querySelector("[data-invite-hint] [data-copy-id]")).not.toBeNull();
  });

  test("two quick Copy taps leave the hint empty again", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true,
    });
    const host = mountRow("creator");
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(500);
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(7000);
    const slot = host.querySelector("[data-invite-hint] [data-copy-id]");
    expect(slot?.textContent).toBe("");
    expect(slot?.getAttribute("data-copy-id")).toBe("");
  });

  test("a reader or a missing invite code renders no button", () => {
    expect(mountRow("reader").querySelectorAll("button")).toHaveLength(0);
    expect(mountRow("creator", false).querySelectorAll("button")).toHaveLength(0);
  });
});

describe("invite card send hint", () => {
  test("the Admin sees where to send the link", () => {
    const host = mount("creator");
    expect(host.textContent).toContain(LINE);
  });

  test("without a share menu, the line stays after Copy turns back", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true,
    });
    const host = mount("creator");
    const label = copyButton(host)!.textContent!.trim();
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copyButton(host)!.textContent).toBe("Copied ✓");
    expect(
      host.querySelector('[data-invite-hint] [data-copy-id="invite.copied_paste_it"]'),
    ).not.toBeNull();
    expect(host.textContent).not.toContain(LINE);
    await vi.advanceTimersByTimeAsync(7000);
    expect(copyButton(host)!.textContent!.trim()).toBe(label);
    expect(host.textContent).toContain(LINE);
  });

  test("without a share menu, the copied hint stays long enough to read", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true,
    });
    const host = mount("creator");
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(5000);
    expect(
      host.querySelector('[data-invite-hint] [data-copy-id="invite.copied_paste_it"]'),
    ).not.toBeNull();
  });

  test("the invite buttons are plain", () => {
    const host = mount("creator");
    expect(copyButton(host)!.className).toContain("ui-btn-ghost");
    expect(host.querySelectorAll(".ui-btn-primary")).toHaveLength(0);
  });

  test("two quick Copy taps still bring the send line back, with its span", async () => {
    vi.useFakeTimers();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn(async () => {}) },
      configurable: true,
    });
    const host = mount("creator");
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(500);
    copyButton(host)!.click();
    await vi.advanceTimersByTimeAsync(7000);
    expect(host.textContent).toContain(LINE);
    expect(
      host.querySelector('[data-invite-hint] [data-copy-id="invite.send_it_in_any_chat"]'),
    ).not.toBeNull();
  });

  test("with the share sheet, both buttons are plain", () => {
    vi.stubGlobal("navigator", { ...navigator, share: vi.fn() });
    const host = mount("creator");
    expect(copyButton(host)!.textContent!.trim()).toBe("Copy invite link");
    expect(copyButton(host)!.className).toContain("ui-btn-ghost");
    expect(host.querySelectorAll(".ui-btn-primary")).toHaveLength(0);
  });

  test("a member sees no line", () => {
    const host = mount("member");
    expect(host.textContent).not.toContain(LINE);
  });

  test("no line while links are being turned off", async () => {
    inviteLink.turnOffLink("f1", "c");
    await new Promise((r) => setTimeout(r, 0));
    const host = mount("creator");
    expect(host.textContent).not.toContain(LINE);
    expect(copyButton(host)!.disabled).toBe(true);
  });
});

describe("friendNamesLine", () => {
  const names = (...n: string[]) => friendNamesLine(n.map((name) => ({ identity: name, name })));
  test.each([
    [["Ben"], "From your friends: Ben. They get the invite in Justus, no link needed."],
    [
      ["Ben", "Kari"],
      "From your friends: Ben or Kari. They get the invite in Justus, no link needed.",
    ],
    [
      ["Ånna", "Kari", "ole"],
      "From your friends: Ånna, Kari or ole. They get the invite in Justus, no link needed.",
    ],
    [
      ["A", "B", "C", "D", "E"],
      "From your friends: A, B, C or 2 more. They get the invite in Justus, no link needed.",
    ],
  ])("%j", (list, text) => {
    expect(names(...list)).toBe(text);
  });
});

describe("checkCodeLine", () => {
  test("is null without a code", () => {
    expect(checkCodeLine(undefined, "Anna")).toBeNull();
  });
  test("says what the words are for, then shows them on their own line", () => {
    const host = document.createElement("div");
    render(checkCodeLine("maple river stone", "Anna"), host);
    expect(host.textContent?.replace(/\s+/g, " ").trim()).toBe(
      `${copy("invite.may_ask_you_for_these", { owner: "Anna" })} maple river stone`,
    );
    const ps = [...host.querySelectorAll("p")];
    expect(ps[0]?.className).toContain("text-muted");
    expect(ps.at(-1)?.className).toContain("text-sm");
    expect(ps.at(-1)?.className).not.toContain("text-lg");
    const last = [...host.querySelectorAll("p")].at(-1);
    expect(last?.textContent?.trim()).toBe("maple river stone");
  });
});

describe("joinSheet waiting screen", () => {
  const text = (asks: { code: string; checkCode?: string }[]) => {
    asksHolder.asks = asks;
    const host = document.createElement("div");
    render(joinSheet(), host);
    return host.textContent?.replace(/\s+/g, " ") ?? "";
  };
  test("shows the code stored on this invite's ask", () => {
    const shown = text([{ code: "c1", checkCode: "maple river stone" }]);
    expect(shown).toContain(copy("invite.may_ask_you_for_these", { owner: "Anna" }));
    expect(shown).toContain("maple river stone");
    expect(shown.toLowerCase()).not.toContain("check code");
  });
  test("opens with the waiting title, then the keep-open line", () => {
    const shown = text([]);
    const title = copy("invite.waiting_for_to_let_you_in", { owner: "Anna" });
    const line = copy("invite.keep_justus_open_until", { owner: "Anna" });
    expect(shown.indexOf(title)).toBeGreaterThanOrEqual(0);
    expect(shown.indexOf(title)).toBeLessThan(shown.indexOf(line));
  });
  test("shows no code for another invite's ask", () => {
    const shown = text([{ code: "c2", checkCode: "zoo wrap cat" }]);
    expect(shown).not.toContain(copy("invite.may_ask_you_for_these", { owner: "Anna" }));
    expect(shown).not.toContain("zoo wrap cat");
  });
  test("shows no code when the ask has none", () => {
    expect(text([{ code: "c1" }])).not.toContain(
      copy("invite.may_ask_you_for_these", { owner: "Anna" }),
    );
  });
});

describe("waiting invites line", () => {
  const WAIT = "Invites waiting for friends.";
  const mountWith = (role: string, waitingFor?: string[], friends: Record<string, string> = {}) => {
    const host = document.createElement("div");
    document.body.append(host);
    const f = { ...folder(role), waitingFor } as FolderSummary;
    render(
      invitePanel(f, "Nils", "Nils", false, () => {}, [], friends),
      host,
    );
    return host;
  };

  test("no line without waiting invites", () => {
    expect(waitingLine(undefined)).toBeNull();
    expect(waitingLine([])).toBeNull();
    expect(mountWith("creator", []).textContent).not.toContain(WAIT);
  });

  test("the Admin sees the line", () => {
    expect(waitingLine(["k"])).toContain(WAIT);
    expect(mountWith("creator", ["k"], { k: "Kari" }).textContent).toContain(WAIT);
  });

  test("the line shows when no friend can be added", () => {
    expect(mountWith("creator", ["k"]).textContent).toContain(WAIT);
  });

  test("a member never sees it", () => {
    expect(mountWith("member", ["k"]).textContent).not.toContain(WAIT);
  });
});

describe("invited friends list", () => {
  afterEach(() => document.body.replaceChildren());
  const takeBack = vi.hoisted(() => vi.fn());
  vi.mock("../machines/people-machine", async (orig) => ({
    ...(await orig<object>()),
    people: { takeBackInvite: takeBack },
  }));

  const mountInvited = (
    role: string,
    invitedFriends: { identity: string; role: "reader" | "member" }[] | undefined,
    opts: {
      friends?: Record<string, string>;
      members?: string[];
      busy?: boolean;
      error?: string;
    } = {},
  ) => {
    const host = document.createElement("div");
    document.body.append(host);
    const f = { ...folder(role), invitedFriends } as FolderSummary;
    render(
      invitePanel(
        f,
        "Nils",
        "Nils",
        false,
        () => {},
        opts.members ?? [],
        opts.friends ?? {},
        opts.busy ?? false,
        opts.error ?? null,
      ),
      host,
    );
    return host;
  };
  const button = (host: HTMLElement) => host.querySelector<HTMLButtonElement>("li button");

  test("lists a friend with the role and a Cancel invite button", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }], {
      friends: { k: "Kari" },
    });
    expect(host.textContent).toContain("Invited, not in yet");
    expect(host.querySelector("li")?.textContent).toContain("Kari");
    expect(
      host
        .querySelector('[data-copy-id="member.invited_can_only_look"]')
        ?.parentElement?.textContent?.trim(),
    ).toBe("Hasn't joined yet · can only look");
    expect(button(host)?.getAttribute("aria-label")).toBe("Cancel Kari's invite");
  });

  test("a row for a friend who can add photos says so", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "member" }], {
      friends: { k: "Kari" },
    });
    expect(
      host
        .querySelector('[data-copy-id="member.invited_can_add_photos"]')
        ?.parentElement?.textContent?.trim(),
    ).toBe("Hasn't joined yet · can add photos and videos");
  });

  test("a friend without a saved name is Someone you invited", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }]);
    expect(host.textContent).toContain("Someone you invited");
    expect(button(host)?.getAttribute("aria-label")).toBe("Cancel this invite");
  });

  test("someone already in the album is not listed", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }], { members: ["k"] });
    expect(host.textContent).not.toContain("Invited, not in yet");
    expect(host.querySelector("li")).toBeNull();
  });

  test("an invited friend is not offered again, but the list shows", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }], {
      friends: { k: "Kari" },
    });
    expect(host.textContent).not.toContain("From your friends");
    expect(host.textContent).not.toContain("Add a friend");
    expect(host.textContent).toContain("Kari");
  });

  test("busy disables Cancel invite", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }], { busy: true });
    expect(button(host)?.disabled).toBe(true);
  });

  test("a member never sees the list", () => {
    const host = mountInvited("member", [{ identity: "k", role: "reader" }]);
    expect(host.textContent).not.toContain("Invited, not in yet");
  });

  test("clicking Cancel invite asks the machine", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }], {
      friends: { k: "Kari" },
    });
    button(host)?.click();
    expect(takeBack).toHaveBeenCalledWith("f1", "k", "Kari");
  });

  const mountDeclined = (
    declinedFriends: string[],
    options: { friends?: Record<string, string>; members?: string[] } = {},
  ) => {
    const host = document.createElement("div");
    document.body.append(host);
    const declinedFolder: FolderSummary = { ...folder("creator"), declinedFriends };
    render(
      invitePanel(
        declinedFolder,
        "Nils",
        "Nils",
        false,
        () => {},
        options.members ?? [],
        options.friends ?? {},
        true,
      ),
      host,
    );
    return host;
  };

  test("a friend who declined has a row saying so and a Clear button, under the heading", () => {
    const host = mountDeclined(["k"], { friends: { k: "Kari" } });
    expect(host.textContent).toContain("Invited, not in yet");
    const row = host.querySelector('[data-declined-friend="k"]');
    expect(row?.textContent).toContain("Kari");
    expect(row?.textContent).toContain("Declined your invite");
    expect(button(host)?.textContent?.trim()).toBe("Clear");
    expect(button(host)?.getAttribute("aria-label")).toBe("Clear Kari's declined invite");
    expect(button(host)?.disabled).toBe(false);
  });

  test("friends who have not joined are listed before those who declined", () => {
    const host = document.createElement("div");
    const both: FolderSummary = {
      ...folder("creator"),
      invitedFriends: [{ identity: "k", role: "reader" }],
      declinedFriends: ["o"],
    };
    render(
      invitePanel(both, "Nils", "Nils", false, () => {}, [], { k: "Kari", o: "Ole" }),
      host,
    );
    const names = [...host.querySelectorAll("li .font-semibold")].map((name) => name.textContent);
    expect(names).toEqual(["Kari", "Ole"]);
  });

  test("a declined friend without a saved name is Someone you invited, and the button reads Clear", () => {
    const host = mountDeclined(["k"]);
    expect(host.textContent).toContain("Someone you invited");
    expect(button(host)?.hasAttribute("aria-label")).toBe(false);
  });

  test("a declined friend who is now a member is not listed", () => {
    const host = mountDeclined(["k"], { members: ["k"] });
    expect(host.textContent).not.toContain("Invited, not in yet");
    expect(host.querySelector("[data-declined-friend]")).toBeNull();
  });

  test("a declined friend is offered under Add a friend again", () => {
    const host = mountDeclined(["k"], { friends: { k: "Kari" } });
    expect(host.textContent).toContain("From your friends: Kari.");
    expect(host.textContent).toContain("Add a friend");
  });

  test("Clear takes the friend off the declined list and leaves focus on the card heading", () => {
    const host = mountDeclined(["k"]);
    button(host)?.click();
    expect(gateway.clearDeclinedFriend).toHaveBeenCalledWith("f1", "k");
    expect(document.activeElement).toBe(host.querySelector("[data-invite-heading]"));
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  test("a failed Cancel invite still shows its alert once no row is left", () => {
    const host = mountInvited("creator", [], { error: "boom" });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't cancel the invite. Try again.",
    );
    expect(host.textContent).not.toContain("Invited, not in yet");
  });

  test("a failed Cancel invite shows an alert in the card", () => {
    const host = mountInvited("creator", [{ identity: "k", role: "reader" }], { error: "boom" });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      "Couldn't cancel the invite. Try again.",
    );
  });
});

describe("joinSheet update screen", () => {
  test("renders as the waiting sheet, not the decline sheet", async () => {
    const mod = await import("../machines/sharing/join-request");
    const spy = vi.spyOn(mod, "joinViewOf").mockReturnValue({
      state: "waitingForYouToUpdate",
      invite: { code: "c1", album: "Lisbon", ownerName: "Anna" },
      error: "",
    } as ReturnType<typeof mod.joinViewOf>);
    const host = document.createElement("div");
    render(joinSheet(), host);
    spy.mockRestore();
    const text = host.textContent?.replace(/\s+/g, " ") ?? "";
    expect(text).not.toContain("didn't accept");
    expect(text).not.toContain(copy("invite.keep_justus_open_until", { owner: "Anna" }));
    expect(text).toContain("Update Justus to join “Lisbon”");
    expect(host.querySelector("#join-sheet-waiting-line")?.textContent?.trim()).toBe(
      "Your request isn't sent yet. It's saved on this phone and goes to Anna after you update Justus and open it.",
    );
    expect(text).toContain("Cancel request");
    expect(text).toContain("Close");
  });

  describe("a stopped link", () => {
    const STATES = [
      [
        "linkEndedByAdmin",
        "Anna turned off this link.",
        "Ask Anna for a new link if you still want to join.",
        true,
      ],
      [
        "linkTurnedOffByAdmin",
        "Anna turned off this link.",
        "Ask Anna for a new link if you still want to join.",
        true,
      ],
      ["linkReplacedByAdmin", "Anna turned off this link.", "Ask Anna for the new link.", true],
      [
        "albumDeletedByAdmin",
        "Anna deleted this album.",
        "There is nothing to join any more.",
        false,
      ],
      [
        "linkStoppedForUnknownReason",
        "This invite link no longer works.",
        "Ask Anna for a new one.",
        false,
      ],
    ] as const;

    async function draws(state: string) {
      const mod = await import("../machines/sharing/join-request");
      const spy = vi.spyOn(mod, "joinViewOf").mockReturnValue({
        state,
        invite: { code: "c9", album: "Lisbon", ownerName: "Anna" },
        error: "",
      } as ReturnType<typeof mod.joinViewOf>);
      const draw = () => {
        const host = document.createElement("div");
        render(joinSheet(), host);
        return host.textContent?.replace(/\s+/g, " ") ?? "";
      };
      asksHolder.asks = [];
      const none = draw();
      asksHolder.asks = [{ code: "other" }];
      const askedElsewhere = draw();
      asksHolder.asks = [{ code: "c9" }];
      const asked = draw();
      asksHolder.asks = [{ code: "c9", closed: true }];
      const askedThenClosed = draw();
      asksHolder.asks = [{ code: "c9", status: "linkOff", declinedEarlier: true }];
      const declinedThenOff = draw();
      asksHolder.asks = [];
      spy.mockRestore();
      return {
        none,
        askedElsewhere,
        asked,
        askedThenClosed,
        declinedThenOff,
      };
    }

    test("the Close button and the backdrop both close the stopped link", async () => {
      const mod = await import("../machines/sharing/join-request");
      const view = vi.spyOn(mod, "joinViewOf").mockReturnValue({
        state: "linkTurnedOffByAdmin",
        invite: { code: "c9", album: "Lisbon", ownerName: "Anna" },
        error: "",
      } as ReturnType<typeof mod.joinViewOf>);
      const close = vi.spyOn(mod.join, "closeStoppedLink").mockImplementation(() => {});
      asksHolder.asks = [{ code: "c9" }];
      const host = document.createElement("div");
      render(joinSheet(), host);
      asksHolder.asks = [];
      view.mockRestore();
      const button = [...host.querySelectorAll("button")].find((b) =>
        b.textContent?.includes("Close"),
      );
      button?.click();
      expect(close).toHaveBeenCalledTimes(1);
      const dialog = host.querySelector<HTMLElement>("dialog");
      dialog?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      dialog?.click();
      expect(close).toHaveBeenCalledTimes(2);
      close.mockRestore();
    });

    test.each(STATES)("%s names the reason", async (state, title, body, askedLine) => {
      const { none, askedElsewhere, asked, askedThenClosed, declinedThenOff } = await draws(state);
      const line = "Your request wasn't answered.";
      for (const text of [asked, none, askedElsewhere, askedThenClosed]) {
        expect(text).not.toContain("didn't accept");
      }
      expect(declinedThenOff.includes("Anna didn't accept.")).toBe(askedLine);
      expect(declinedThenOff.includes(line)).toBe(false);
      for (const text of [none, askedElsewhere, asked]) {
        expect(text).toContain(title);
        expect(text).toContain(body);
        expect(text).toContain("Close");
        expect(text).not.toContain("Cancel request");
        expect(text).not.toMatch(/remove/i);
      }
      expect(none).not.toContain(line);
      expect(askedElsewhere).not.toContain(line);
      expect(askedThenClosed).not.toContain(line);
      if (askedLine) expect(asked).toContain(line);
      else expect(asked).not.toContain(line);
    });
  });

  test("the checking sheet names nobody and has no button", async () => {
    const mod = await import("../machines/sharing/join-request");
    const view = vi.spyOn(mod, "joinViewOf").mockReturnValue({
      state: "checkingLink",
      invite: { code: "c9", album: "Lisbon", ownerName: "Anna" },
      error: "",
    } as ReturnType<typeof mod.joinViewOf>);
    const host = document.createElement("div");
    render(joinSheet(), host);
    view.mockRestore();
    expect(host.textContent?.replace(/\s+/g, " ").trim()).toBe("Checking the link…");
    expect(host.querySelectorAll("button")).toHaveLength(0);
  });

  test("the plain waiting sheet keeps its own text", () => {
    const host = document.createElement("div");
    render(joinSheet(), host);
    const text = host.textContent?.replace(/\s+/g, " ") ?? "";
    expect(text).toContain(copy("invite.keep_justus_open_until", { owner: "Anna" }));
    expect(text).not.toContain("Update Justus to join");
  });
});

describe("pendingCard", () => {
  const status = (name: string, pending = true) =>
    ({ folder: { id: "f1", pending }, members: [{ name, admin: true }] }) as never;
  const text = (s: never) => {
    const host = document.createElement("div");
    render(pendingCard(s), host);
    return host.textContent?.replace(/\s+/g, " ").trim() ?? "";
  };

  test("names the Admin", () => {
    expect(text(status("Ada"))).toContain("Ada needs to open Justus");
  });
  test("an Admin with no name yet reads as the person who invited you", () => {
    expect(text(status("Unknown device"))).toContain(
      "The person who invited you needs to open Justus",
    );
  });
  test("is nothing when the album is not pending", () => {
    expect(pendingCard(status("Ada", false))).toBeNull();
    expect(pendingCard(null)).toBeNull();
  });
});

describe("checkCodeLine with a request saved by an older version", () => {
  test.each(["the Admin", ""])("reads %j as the person who invited you", (name) => {
    const host = document.createElement("div");
    render(checkCodeLine("maple river stone", name), host);
    expect(host.querySelector("p")?.textContent).toBe(
      copy("invite.may_ask_you_for_these", {
        owner: copy("invite_link.the_person_who_invited_you"),
      }),
    );
  });
});
