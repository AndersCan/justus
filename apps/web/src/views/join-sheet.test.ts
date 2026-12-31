// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import type { JoinView } from "../machines/sharing/join-request";
import { EXPIRED_LINK } from "../machines/sharing/join-request-machine";
import { parseInviteLink } from "../utils/invite-link";
import { renderJoinSheet } from "./join-sheet";

/** An open invite whose names came from the Admin's phone. */
const invite = {
  code: "a".repeat(64),
  owner: "b".repeat(64),
  album: "Spain 2026",
  ownerName: "Nils",
};
const owner = invite.ownerName;
const nothing = () => {};
const actions = {
  closeStoppedLink: nothing,
  notNow: nothing,
  askToJoin: nothing,
  cancelRequest: nothing,
  closeWaiting: nothing,
  dismissDecline: nothing,
  askAgain: nothing,
};

const noSheet: JoinView["state"][] = [
  "noInviteOpen",
  "showingLinkProblem",
  "showingHowToCopy",
  "showingWelcome",
  "holdingInviteUntilWelcomeEnds",
  "checkingPastedLink",
];
const STOPPED = ["expired", "turnedOff", "ended", "replaced", "albumDeleted", "noReason"] as const;
const WAITING = ["adminToAccept", "youToUpdate", "gettingAlbum", "cannotOpen"] as const;
/** A state of the machine, or a stopped link with its reason, or a waiting request with its step. */
type Screen =
  | JoinView["state"]
  | `stopped:${(typeof STOPPED)[number]}`
  | `waiting:${(typeof WAITING)[number]}`;

/** What the sheet gets for a screen. */
function viewOf(screen: Screen, shown: NonNullable<JoinView["invite"]>): JoinView {
  const step = WAITING.find((each) => screen === `waiting:${each}`);
  if (step !== undefined) {
    return { state: "waitingToJoin", invite: { ...shown, step }, error: "" };
  }
  const why = STOPPED.find((each) => screen === `stopped:${each}`);
  if (why === undefined) return { state: screen as JoinView["state"], invite: shown, error: "" };
  return {
    state: "linkStopped",
    invite: why === "noReason" ? shown : { ...shown, why },
    error: "",
  };
}

const labels: [Screen, string][] = [
  ["checkingLink", copy("join_request.checking_the_link")],
  ["decidingToAsk", copy("invite.ask_to_join", { album: invite.album })],
  ["sendingRequest", copy("invite.ask_to_join", { album: invite.album })],
  ["waiting:adminToAccept", copy("invite.waiting_to_join", { album: invite.album })],
  ["waiting:youToUpdate", copy("invite.update_justus_to_join", { album: invite.album })],
  ["waiting:gettingAlbum", copy("invite.accepted", { owner })],
  ["waiting:cannotOpen", copy("invite.couldn_t_join", { album: invite.album })],
  ["declinedByAdmin", copy("invite.didn_t_accept_your_request", { owner })],
  ["sendingRequestAgain", copy("invite.didn_t_accept_your_request", { owner })],
  ["declinedTwiceByAdmin", copy("invite.didn_t_accept_your_request_twice", { owner })],
  ["stopped:expired", EXPIRED_LINK],
  ["stopped:turnedOff", copy("join_request.owner_turned_off_this_link", { owner })],
  ["stopped:ended", copy("join_request.owner_turned_off_this_link", { owner })],
  ["stopped:replaced", copy("join_request.owner_turned_off_this_link", { owner })],
  ["stopped:albumDeleted", copy("join_request.owner_deleted_this_album", { owner })],
  ["stopped:noReason", copy("join_request.this_invite_link_no_longer")],
];

function draw(state: Screen) {
  const div = document.createElement("div");
  render(renderJoinSheet(viewOf(state, invite), actions), div);
  return div;
}

describe("renderJoinSheet", () => {
  test.each(noSheet)("%s draws no sheet", (state) => {
    expect(draw(state).querySelectorAll("dialog")).toHaveLength(0);
  });

  test.each(labels)("%s draws its sheet", (state, label) => {
    const dialogs = draw(state).querySelectorAll("dialog");
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]?.getAttribute("aria-label")).toBe(label);
  });

  test("Not now is the dismiss button only while it is enabled", () => {
    const notNow = vi.fn();
    const sheetFor = (state: Screen) => {
      const div = document.createElement("div");
      document.body.append(div);
      render(renderJoinSheet(viewOf(state, invite), { ...actions, notNow }), div);
      return div;
    };
    const deciding = sheetFor("decidingToAsk");
    deciding.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(notNow).toHaveBeenCalledTimes(1);
    const sending = sheetFor("sendingRequest");
    sending.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(notNow).toHaveBeenCalledTimes(1);
  });

  test("the declined sheet offers Not now and Try again, and Try again is the primary", () => {
    const askAgain = vi.fn();
    const dismissDecline = vi.fn();
    const div = document.createElement("div");
    render(
      renderJoinSheet(
        { state: "declinedByAdmin", invite, error: "" },
        { ...actions, askAgain, dismissDecline },
      ),
      div,
    );
    const buttons = [...div.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(["Not now", "Try again"]);
    expect(buttons[0]?.hasAttribute("data-dismiss")).toBe(true);
    expect(buttons[0]?.hasAttribute("autofocus")).toBe(true);
    expect(buttons[1]?.className).toBe("ui-btn-primary");
    buttons[1]?.click();
    expect(askAgain).toHaveBeenCalledTimes(1);
    buttons[0]?.click();
    expect(dismissDecline).toHaveBeenCalledTimes(1);
    expect(div.querySelector('[role="alert"]')).toBeNull();
  });

  test("while Try again is sending, both buttons are disabled and the title stays", () => {
    const askAgain = vi.fn();
    const dismissDecline = vi.fn();
    const div = document.createElement("div");
    render(
      renderJoinSheet(
        { state: "sendingRequestAgain", invite, error: "" },
        { ...actions, askAgain, dismissDecline },
      ),
      div,
    );
    const buttons = [...div.querySelectorAll("button")];
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(["Not now", "Try again"]);
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
    expect(div.querySelector("h3")?.textContent).toBe(
      copy("invite.didn_t_accept_your_request", { owner }),
    );
    const declined = document.createElement("div");
    render(renderJoinSheet({ state: "declinedByAdmin", invite, error: "" }, actions), declined);
    expect([...declined.querySelectorAll("button")].map((b) => b.disabled)).toEqual([false, false]);
  });

  test("the declined-twice sheet offers only Close, and Close dismisses", () => {
    const dismissDecline = vi.fn();
    const askAgain = vi.fn();
    const div = document.createElement("div");
    render(
      renderJoinSheet(
        { state: "declinedTwiceByAdmin", invite, error: "" },
        { ...actions, dismissDecline, askAgain },
      ),
      div,
    );
    const buttons = [...div.querySelectorAll("button")];
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(["Close"]);
    expect(buttons[0]?.hasAttribute("data-dismiss")).toBe(true);
    expect(buttons[0]?.hasAttribute("autofocus")).toBe(true);
    expect(buttons[0]?.classList.contains("ui-btn-ghost")).toBe(true);
    buttons[0]?.click();
    expect(dismissDecline).toHaveBeenCalledTimes(1);
    expect(askAgain).not.toHaveBeenCalled();
  });

  test("a failed Try again shows its error on the declined sheet", () => {
    const div = document.createElement("div");
    render(renderJoinSheet({ state: "declinedByAdmin", invite, error: "Nope." }, actions), div);
    expect(div.querySelector('[role="alert"]')?.textContent?.trim()).toBe("Nope.");
    expect(div.querySelector("details")).toBeNull();
  });

  test("a send that failed shows the raw message under Details", () => {
    const div = document.createElement("div");
    const view = { state: "decidingToAsk", invite, error: "Nope.", detail: "socket gone" } as const;
    render(renderJoinSheet(view, actions), div);
    expect(div.querySelector("details pre")?.textContent).toContain("Error: socket gone");
  });

  test("waiting backs out with Close, never Cancel request", () => {
    const closeWaiting = vi.fn();
    const cancelRequest = vi.fn();
    const div = document.createElement("div");
    document.body.append(div);
    render(
      renderJoinSheet(viewOf("waiting:adminToAccept", invite), {
        ...actions,
        closeWaiting,
        cancelRequest,
      }),
      div,
    );
    div.querySelector("dialog")?.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(closeWaiting).toHaveBeenCalledTimes(1);
    expect(cancelRequest).not.toHaveBeenCalled();
  });

  describe("when the link named another album", () => {
    const mismatch = { ...invite, linkAlbum: "Grandma's photos" };
    const drawWith = (state: Screen, inv: typeof mismatch | typeof invite) => {
      const div = document.createElement("div");
      render(renderJoinSheet(viewOf(state, inv), actions), div);
      return div;
    };
    const buttons = (div: HTMLElement) =>
      [...div.querySelectorAll("button")].map((b) => [b.textContent?.trim(), b.className]);

    test("the waiting screen shows the line and the help, and Cancel request is the main button", () => {
      const div = drawWith("waiting:adminToAccept", mismatch);
      const block = div.querySelector("[data-link-named-other]");
      expect(block?.textContent).toContain(
        `The link named “Grandma's photos”. This album is “${invite.album}” by ${owner}.`,
      );
      expect(block?.textContent).toContain("tap OK; if not, tap Cancel request.");
      expect(buttons(div)).toEqual([
        ["Cancel request", "ui-btn-primary"],
        ["OK", "ui-btn-ghost"],
      ]);
      expect(div.querySelector("[data-dismiss]")?.textContent?.trim()).toBe("OK");
      expect(div.querySelector("[autofocus]")?.textContent?.trim()).toBe("Cancel request");
    });

    test("the waiting title shows the Admin's name, and the warning still names the link's", () => {
      const div = drawWith("waiting:adminToAccept", mismatch);
      expect(div.querySelector("h3")?.textContent).toBe(
        copy("invite.waiting_to_join", { album: invite.album }),
      );
      expect(div.querySelector("[data-link-named-other]")?.textContent).toContain(
        "Grandma's photos",
      );
    });

    test("without a mismatch the buttons are as before, with Close focused", () => {
      for (const inv of [invite, { ...invite, linkAlbum: " spain 2026 " }]) {
        const div = drawWith("waiting:adminToAccept", inv);
        expect(div.querySelector("[data-link-named-other]")).toBeNull();
        expect(buttons(div)).toEqual([
          ["Cancel request", "ui-btn-ghost mr-auto"],
          ["OK", "ui-btn-primary"],
        ]);
        expect(div.querySelector("[autofocus]")?.textContent?.trim()).toBe("OK");
      }
    });

    test("Cancel request sits at the start of the row unless it is the main button", () => {
      function atStart(div: HTMLElement) {
        return div.querySelector("button")?.classList.contains("mr-auto");
      }
      expect(atStart(drawWith("waiting:adminToAccept", mismatch))).toBe(false);
      expect(atStart(drawWith("waiting:adminToAccept", invite))).toBe(true);
      expect(atStart(drawWith("waiting:youToUpdate", invite))).toBe(true);
      expect(atStart(drawWith("waiting:cannotOpen", invite))).toBe(false);
      expect(atStart(drawWith("waiting:gettingAlbum", invite))).toBe(true);
    });

    test("the other screens show no warning", () => {
      for (const state of ["waiting:youToUpdate", "decidingToAsk", "declinedByAdmin"] as const) {
        expect(drawWith(state, mismatch).querySelector("[data-link-named-other]")).toBeNull();
      }
    });

    test("the warning arriving keeps the same buttons, so focus stays where it was", () => {
      const div = document.createElement("div");
      const view = (inv: typeof mismatch | typeof invite) =>
        renderJoinSheet(viewOf("waiting:adminToAccept", inv), actions);
      render(view({ ...mismatch, album: "", ownerName: "" }), div);
      const before = [...div.querySelectorAll("button")];
      render(view(mismatch), div);
      // Focus does not move to the warning, so it is announced instead.
      expect(div.querySelector("[data-link-named-other]")?.getAttribute("role")).toBe("status");
      const after = [...div.querySelectorAll("button")];
      expect(after).toHaveLength(2);
      expect(after.every((b, i) => b === before[i])).toBe(true);
    });

    test("an unknown owner reads as the person who invited you", () => {
      const div = drawWith("waiting:adminToAccept", { ...mismatch, ownerName: "" });
      expect(div.querySelector("[data-link-named-other]")?.textContent).toContain(
        "by the person who invited you.",
      );
    });
  });

  test("checking the link has nothing to dismiss it", () => {
    const div = draw("checkingLink");
    expect(div.querySelector("[data-dismiss]")).toBeNull();
  });

  test("lines appear only where given", () => {
    const div = document.createElement("div");
    render(
      renderJoinSheet(viewOf("waiting:adminToAccept", invite), actions, {
        checkCode: "one-two-three",
      }),
      div,
    );
    expect(div.textContent).toContain("one-two-three");
  });

  test("the asked line sits under stopped-link titles only", () => {
    const at = (state: Screen) => {
      const div = document.createElement("div");
      render(renderJoinSheet(viewOf(state, invite), actions, { asked: "ASKED" }), div);
      return div.textContent;
    };
    expect(at("stopped:turnedOff")).toContain("ASKED");
    expect(at("stopped:ended")).toContain("ASKED");
    expect(at("stopped:replaced")).toContain("ASKED");
    expect(at("stopped:albumDeleted")).not.toContain("ASKED");
    expect(at("stopped:noReason")).not.toContain("ASKED");
  });
});

describe("renderJoinSheet when the owner's name is not known", () => {
  const states = labels.map(([state]) => state);
  const drawFor = (state: Screen, ownerName: string) => {
    const div = document.createElement("div");
    render(renderJoinSheet(viewOf(state, { ...invite, ownerName }), actions), div);
    return div;
  };

  test.each(
    states.flatMap(
      (s) =>
        [
          [s, ""],
          [s, "the Admin"],
        ] as const,
    ),
  )("%s with name %j never says Admin", (state, ownerName) => {
    const text = drawFor(state, ownerName).textContent ?? "";
    expect(text).not.toContain("Admin");
    expect(
      drawFor(state, ownerName).querySelector("dialog")?.getAttribute("aria-label"),
    ).not.toContain("Admin");
  });

  test("a stopped link starts its title with a capital", () => {
    expect(drawFor("stopped:turnedOff", "").querySelector("h3")?.textContent).toBe(
      "The person who invited you turned off this link.",
    );
  });

  test("the ask sheet starts its body with a capital", () => {
    expect(drawFor("decidingToAsk", "the Admin").querySelector("p")?.textContent).toContain(
      "The person who invited you will see your name",
    );
  });

  test("a mid-sentence line uses the lowercase form", () => {
    const div = document.createElement("div");
    const unnamedInvite = { ...invite, album: "", ownerName: "" };
    render(renderJoinSheet(viewOf("waiting:adminToAccept", unnamedInvite), actions), div);
    expect(div.querySelector("h3")?.textContent).toBe(
      copy("invite.waiting_for_to_let_you_in", {
        owner: copy("invite_link.the_person_who_invited_you"),
      }),
    );
  });
});

describe("renderJoinSheet picks the start or mid form for every owner line", () => {
  const P = "the person who invited you";
  const C = "The person who invited you";
  const textOf = (state: Screen) => {
    const div = document.createElement("div");
    render(renderJoinSheet(viewOf(state, { ...invite, ownerName: "" }), actions), div);
    return (div.textContent ?? "").replace(/\s+/g, " ").trim();
  };

  test.each([
    ["stopped:turnedOff", `${C} turned off this link.`, `Ask ${P} for a new link`],
    ["stopped:ended", `${C} turned off this link.`, `Ask ${P} for a new link`],
    ["stopped:replaced", `${C} turned off this link.`, `Ask ${P} for the new link.`],
    ["stopped:albumDeleted", `${C} deleted this album`, ""],
    ["declinedByAdmin", `${C} didn't accept.`, ""],
    ["sendingRequestAgain", `${C} didn't accept.`, ""],
    ["waiting:adminToAccept", `Keep Justus open until ${P} accepts.`, ""],
    ["waiting:youToUpdate", `goes to ${P} once you update and open Justus`, ""],
    ["waiting:gettingAlbum", `${C} accepted.`, "until “Spain 2026” is here."],
    ["waiting:cannotOpen", "Couldn't join", `Ask ${P} to remove you from the album`],
    ["stopped:expired", `Ask ${P} for a new one.`, ""],
  ] as const)("%s reads %j and %j", (state, first, second) => {
    const text = textOf(state);
    expect(text).toContain(first);
    expect(text).toContain(second);
  });
});

describe("renderJoinSheet names", () => {
  const A = "a".repeat(64);
  const B = "b".repeat(64);
  const parsed = parseInviteLink(`justus://join?i=${A}&o=${B}&n=Holiday&a=Mallory`);
  if (parsed.kind !== "invite") throw new Error("expected invite");
  /** What the screen holds for an edited link without a name, before the Admin's phone has answered. */
  const unnamed = { ...parsed.invite, album: "", ownerName: "", linkAlbum: undefined };
  const drawUnnamed = (state: Screen) => {
    const div = document.createElement("div");
    render(renderJoinSheet(viewOf(state, unnamed), actions), div);
    return div;
  };

  test("an edited link shows the album name from the link, never the inviter's name", () => {
    const named = { ...parsed.invite, album: "", ownerName: "" };
    function titleAndText(state: Screen) {
      const div = document.createElement("div");
      render(renderJoinSheet(viewOf(state, named), actions), div);
      return { title: div.querySelector("h3")?.textContent, text: div.textContent ?? "" };
    }
    const ask = titleAndText("decidingToAsk");
    const waiting = titleAndText("waiting:adminToAccept");
    expect({ ask: ask.title, waiting: waiting.title }).toEqual({
      ask: copy("invite.ask_to_join", { album: "Holiday" }),
      waiting: copy("invite.waiting_to_join", { album: "Holiday" }),
    });
    expect(ask.text).not.toMatch(/Mallory/);
    expect(waiting.text).not.toMatch(/Mallory/);
  });

  test("the question without an album name says 'this album'", () => {
    expect(drawUnnamed("decidingToAsk").querySelector("h3")?.textContent).toBe(
      copy("invite.ask_to_join_unnamed"),
    );
    expect(drawUnnamed("sendingRequest").querySelector("h3")?.textContent).toBe(
      copy("invite.ask_to_join_unnamed"),
    );
  });

  test("the update title without an album name is unquoted and names no stand-in", () => {
    const title = drawUnnamed("waiting:youToUpdate").querySelector("h3")?.textContent ?? "";
    const unnamedText = copy("invite.update_justus_to_join_unnamed");
    // Splitting on the curly quotes leaves one piece only when neither quote is present.
    expect(title.split(/[“”]/)).toEqual([unnamedText]);
    expect(title).toBe(unnamedText);
  });

  test("the update title with an album name keeps the quoted album name", () => {
    expect(draw("waiting:youToUpdate").querySelector("h3")?.textContent).toBe(
      copy("invite.update_justus_to_join", { album: invite.album }),
    );
  });

  test("the waiting body is the keep-open line: answers when unnamed, accepts when named", () => {
    const body = (div: HTMLElement) =>
      div.querySelector("[data-copy-id]")?.getAttribute("data-copy-id");
    expect(body(drawUnnamed("waiting:adminToAccept"))).toBe("invite.keep_justus_open_until");
    expect(body(draw("waiting:adminToAccept"))).toBe("invite.keep_justus_open_until_accepts");
  });

  test("the dialog is described by its one line", () => {
    const described = (div: HTMLElement) => {
      const id = div.querySelector("dialog")?.getAttribute("aria-describedby");
      return id ? div.querySelector(`#${id}`) : null;
    };
    expect(
      described(draw("waiting:adminToAccept"))?.querySelector(
        '[data-copy-id="invite.keep_justus_open_until_accepts"]',
      ),
    ).toBeTruthy();
    expect(
      described(draw("waiting:youToUpdate"))?.querySelector(
        '[data-copy-id="invite.request_reaches_after_update"]',
      ),
    ).toBeTruthy();
    expect(draw("decidingToAsk").querySelector("dialog")?.hasAttribute("aria-describedby")).toBe(
      false,
    );
    expect(draw("declinedByAdmin").querySelector("dialog")?.hasAttribute("aria-describedby")).toBe(
      false,
    );
  });

  test("a named album shows its name in the title", () => {
    expect(draw("decidingToAsk").querySelector("h3")?.textContent).toBe(
      copy("invite.ask_to_join", { album: "Spain 2026" }),
    );
    expect(draw("waiting:youToUpdate").querySelector("h3")?.textContent).toBe(
      copy("invite.update_justus_to_join", { album: "Spain 2026" }),
    );
  });
});

describe("renderJoinSheet update button", () => {
  const draws = (state: Screen, lines: Parameters<typeof renderJoinSheet>[2]) => {
    const div = document.createElement("div");
    render(renderJoinSheet(viewOf(state, invite), actions, lines), div);
    return div;
  };
  const url = "https://apps.apple.com/app/id6849627255";

  test("update state with a URL has one store link and a ghost Close", () => {
    const div = draws("waiting:youToUpdate", { storeUrl: url });
    const links = div.querySelectorAll("a");
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe(url);
    expect(links[0]?.textContent?.trim()).toBe("Update Justus");
    expect(links[0]?.getAttribute("target")).toBeNull();
    expect(div.querySelector("[data-dismiss]")?.className).toBe("ui-btn-ghost");
  });

  test("update state without a URL has no link and a primary OK", () => {
    const div = draws("waiting:youToUpdate", {});
    expect(div.querySelectorAll("a")).toHaveLength(0);
    expect(div.querySelector("[data-dismiss]")?.className).toBe("ui-btn-primary");
  });

  test("waiting for the Admin with a URL has no link and a primary OK", () => {
    const div = draws("waiting:adminToAccept", { storeUrl: url });
    expect(div.querySelectorAll("a")).toHaveLength(0);
    expect(div.querySelector("[data-dismiss]")?.className).toBe("ui-btn-primary");
  });
});

describe("after the Admin accepted", () => {
  test.each([
    ["waiting:gettingAlbum", copy("invite.ok")],
    ["waiting:cannotOpen", copy("invite.cancel_request")],
  ] as const)(
    "%s keeps Cancel request and Close with %s as the main one, and drops the six words",
    (state, main) => {
      const div = document.createElement("div");
      render(renderJoinSheet(viewOf(state, invite), actions, { checkCode: "six words" }), div);
      const buttons = [...div.querySelectorAll("button")].map((b) => b.textContent?.trim());
      const wayOut = state === "waiting:gettingAlbum" ? copy("invite.ok") : copy("invite.close");
      expect(buttons).toEqual([copy("invite.cancel_request"), wayOut]);
      expect(div.querySelector(".ui-btn-primary")?.textContent?.trim()).toBe(main);
      const cancel = [...div.querySelectorAll("button")][0];
      expect(cancel?.classList.contains("mr-auto")).toBe(state === "waiting:gettingAlbum");
      expect(div.textContent).not.toContain("six words");
    },
  );
});

describe("renderJoinSheet keep-everything choice", () => {
  const askView = (error: string, state: JoinView["state"] = "decidingToAsk") => ({
    state,
    invite,
    error,
  });
  const mount = (view: JoinView) => {
    const ask = vi.fn();
    const div = document.createElement("div");
    render(renderJoinSheet(view, { ...actions, askToJoin: ask }), div);
    return { div, ask };
  };
  const radios = (div: HTMLElement) => [
    ...div.querySelectorAll<HTMLInputElement>('input[name="join-keep"]'),
  ];
  const askButton = (div: HTMLElement) =>
    div.querySelector<HTMLButtonElement>("button.ui-btn-primary");
  const choose = (div: HTMLElement, value: string) => {
    const radio = radios(div).find((r) => r.value === value);
    if (radio) radio.checked = true;
  };

  test("two cards, Download all first and checked", () => {
    const { div } = mount(askView(""));
    const cards = [...div.querySelectorAll("fieldset label:has(input[type=radio])")].map((c) =>
      c.textContent?.replace(/\s+/g, " ").trim(),
    );
    expect(cards).toEqual([
      `${copy("join_keep.download_all")} ${copy("join_keep.download_all_big_line")}`,
      `${copy("join_keep.data_saver")} ${copy("join_keep.data_saver_line")}`,
    ]);
    expect(radios(div).map((r) => r.checked)).toEqual([true, false]);
  });

  test("asking with the default downloads all, videos included, on WiFi", () => {
    const { div, ask } = mount(askView(""));
    askButton(div)?.click();
    expect(ask).toHaveBeenCalledWith({ keepAll: { mobileData: false } });
  });

  test("there is no switch that leaves big videos out", () => {
    expect(mount(askView("")).div.querySelector("[data-keep-big-videos]")).toBeNull();
  });

  const tick = (div: HTMLElement, selector: string) => {
    const box = div.querySelector<HTMLInputElement>(selector);
    if (box) box.checked = true;
  };

  test("Data saver sends no download", () => {
    const { div, ask } = mount(askView(""));
    choose(div, "saver");
    tick(div, "[data-keep-videos-first]");
    askButton(div)?.click();
    expect(ask).toHaveBeenCalledWith({ keepAll: false });
  });

  test("the switch for videos first sends videosFirst, off by default", () => {
    const { div, ask } = mount(askView(""));
    expect(div.querySelector<HTMLInputElement>("[data-keep-videos-first]")?.checked).toBe(false);
    tick(div, "[data-keep-videos-first]");
    askButton(div)?.click();
    expect(ask).toHaveBeenCalledWith({ keepAll: { mobileData: false, videosFirst: true } });
  });

  describe("on a phone", () => {
    beforeEach(() => void Object.assign(window, { BareShell: true }));
    afterEach(() => void Reflect.deleteProperty(window, "BareShell"));

    test("mobile data can be allowed, with and without videos first", () => {
      const { div, ask } = mount(askView(""));
      tick(div, "[data-keep-mobile]");
      askButton(div)?.click();
      expect(ask).toHaveBeenLastCalledWith({ keepAll: { mobileData: true } });
      tick(div, "[data-keep-videos-first]");
      askButton(div)?.click();
      expect(ask).toHaveBeenLastCalledWith({ keepAll: { mobileData: true, videosFirst: true } });
    });
  });

  test("a computer has no mobile data to allow", () => {
    expect(mount(askView("")).div.querySelector("[data-keep-mobile]")).toBeNull();
  });

  test("the choice survives a redraw with an error", () => {
    const { div, ask } = mount(askView(""));
    choose(div, "saver");
    render(renderJoinSheet(askView("Something went wrong"), { ...actions, askToJoin: ask }), div);
    expect(radios(div).map((r) => r.checked)).toEqual([false, true]);
    askButton(div)?.click();
    expect(ask).toHaveBeenCalledWith({ keepAll: false });
  });

  test("the cards are disabled while sending", () => {
    const { div } = mount(askView("", "sendingRequest"));
    expect(div.querySelector<HTMLFieldSetElement>("fieldset")?.disabled).toBe(true);
  });
});
