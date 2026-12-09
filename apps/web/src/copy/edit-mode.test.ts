// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import {
  chooseId,
  clickAction,
  isChanged,
  keyAction,
  saveError,
  saveFailure,
  startEditMode,
  startsOn,
  toggleAction,
} from "./edit-mode";
import { copy } from "./copy";

describe("chooseId", () => {
  it("refuses text that no catalogue id owns", () => {
    expect(chooseId([])).toEqual({
      refuse: "Not editable here: only plain sentences from the copy catalogue can be edited.",
    });
  });

  it("refuses text shared by several ids and names the count", () => {
    expect(chooseId(["a.one", "b.two"])).toEqual({
      refuse: "This text is shared by 2 copy ids; edit it in the copy review.",
    });
  });

  it("opens the one id that owns the text", () => {
    expect(chooseId(["welcome.skip"])).toEqual({ open: "welcome.skip" });
  });
});

describe("saveFailure", () => {
  it("names the server's error when it sent one", () => {
    expect(saveFailure({ reason: 500, body: { error: "disk full" } })).toBe(
      "Not saved (disk full). Fix the text and press Enter, or Escape.",
    );
  });

  it("falls back to the status when the body has no error", () => {
    expect(saveFailure({ reason: 500, body: "<html>" })).toBe(
      "Not saved (500). Fix the text and press Enter, or Escape.",
    );
  });
});

describe("saveError", () => {
  it("is undefined for a saved edit", () => {
    expect(saveError({ response: { ok: true, status: 200 }, body: {} })).toBeUndefined();
  });

  it("names the server's error for a refused save", () => {
    expect(saveError({ response: { ok: false, status: 400 }, body: { error: "unknown id" } })).toBe(
      "Not saved (unknown id). Fix the text and press Enter, or Escape.",
    );
  });

  it("says network error when no response came", () => {
    expect(saveError({ response: undefined, body: undefined })).toBe(
      "Not saved (network error). Fix the text and press Enter, or Escape.",
    );
  });
});

describe("isChanged", () => {
  it("is false for the same words with spaces around them", () => {
    expect(isChanged({ original: "Skip", typed: " Skip\n" })).toBe(false);
  });

  it("is true for new words", () => {
    expect(isChanged({ original: "Skip", typed: "Later" })).toBe(true);
  });
});

describe("keyAction", () => {
  it("lets other keys type", () => {
    expect(keyAction("a", { saving: false })).toBe("type");
    expect(keyAction("a", { saving: true })).toBe("type");
  });

  it("saves on Enter and cancels on Escape", () => {
    expect(keyAction("Enter", { saving: false })).toBe("save");
    expect(keyAction("Escape", { saving: false })).toBe("cancel");
  });

  it("ignores Enter and Escape while a save is in flight, so a second Enter does not save twice", () => {
    expect(keyAction("Enter", { saving: true })).toBe("ignore");
    expect(keyAction("Escape", { saving: true })).toBe("ignore");
  });
});

describe("clickAction", () => {
  const idle = { active: true, inside: false, editing: false, saving: false };

  it("passes every click through when edit mode is off", () => {
    expect(clickAction({ ...idle, active: false })).toBe("pass");
    expect(clickAction({ ...idle, active: false, editing: true })).toBe("pass");
  });

  it("passes a click inside the banner or the open text, so the caret moves", () => {
    expect(clickAction({ ...idle, inside: true })).toBe("pass");
    expect(clickAction({ ...idle, inside: true, editing: true })).toBe("pass");
  });

  it("starts an edit when none is open", () => {
    expect(clickAction(idle)).toBe("start");
  });

  it("cancels the open edit on a click elsewhere", () => {
    expect(clickAction({ ...idle, editing: true })).toBe("cancel");
  });

  it("holds a click elsewhere while a save is in flight", () => {
    expect(clickAction({ ...idle, editing: true, saving: true })).toBe("hold");
  });
});

describe("toggleAction", () => {
  const altE = { code: "KeyE", altKey: true, repeat: false };

  it("ignores keys other than Alt+E", () => {
    expect(toggleAction({ ...altE, altKey: false }, { active: false, saving: false })).toBe(
      "ignore",
    );
  });

  it("shows edit mode when off and hides it when on", () => {
    expect(toggleAction(altE, { active: false, saving: false })).toBe("show");
    expect(toggleAction(altE, { active: true, saving: false })).toBe("hide");
  });

  it("holds while a save is in flight", () => {
    expect(toggleAction(altE, { active: true, saving: true })).toBe("hold");
  });
});

describe("startsOn", () => {
  it("starts on after an odd number of early presses", () => {
    expect([0, 1, 2, 3].map(startsOn)).toEqual([false, true, false, true]);
  });
});

const TITLE = copy("intro_cards.no_server_in_the_middle");

interface Saves {
  /** The JSON bodies the page posted. */
  posts: unknown[];
  fetch: typeof fetch;
}

interface Answer {
  /** 0 fails the request, as a network error does. */
  status: number;
  body?: unknown;
}

/** A dev server that answers every save the same way. */
function server(answer: Answer): Saves {
  const posts: unknown[] = [];
  function fetchFake(_url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    posts.push(JSON.parse(String(init?.body)));
    if (answer.status === 0) return Promise.reject(new TypeError("Failed to fetch"));
    const body = JSON.stringify(answer.body ?? {});
    return Promise.resolve(new Response(body, { status: answer.status }));
  }
  return { posts, fetch: fetchFake };
}

let stopEditMode = (): void => undefined;

afterEach(() => {
  stopEditMode();
  document.body.replaceChildren();
});

function find(selector: string): HTMLElement {
  const element = document.body.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`${selector} did not render`);
  return element;
}

interface WelcomeOptions {
  saves: Saves;
  earlyPresses?: number;
}

/** Welcome's intro title, a Skip button whose label is a `t()` span, and text no id owns. */
function welcome(options: WelcomeOptions) {
  document.body.innerHTML = `<h1>${TITLE}</h1>
    <button><span data-copy-id="welcome.skip">Skip</span></button>
    <p>Not a catalogue sentence</p>`;
  stopEditMode = startEditMode({
    earlyPresses: options.earlyPresses ?? 0,
    fetch: options.saves.fetch,
  });
  return { title: find("h1"), skip: find("[data-copy-id]"), other: find("p") };
}

function pressAltE(): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", altKey: true }));
}

function click(element: Element): void {
  element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

interface Key {
  key: string;
}

function press(element: Element, options: Key): void {
  const init = { key: options.key, bubbles: true, cancelable: true };
  element.dispatchEvent(new KeyboardEvent("keydown", init));
}

function banner(): string | undefined {
  return document.getElementById("copy-edit-banner")?.textContent ?? undefined;
}

function editable(): Element[] {
  return Array.from(document.querySelectorAll("[contenteditable]"));
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("startEditMode", () => {
  it("starts off, and on after an odd number of early Alt+E presses", () => {
    welcome({ saves: server({ status: 200 }) });
    expect(banner()).toBeUndefined();
    stopEditMode();
    welcome({ saves: server({ status: 200 }), earlyPresses: 1 });
    expect(banner()).toMatch(/^Editing text:/);
  });

  it("Alt+E shows the banner, and again hides it", () => {
    welcome({ saves: server({ status: 200 }) });
    pressAltE();
    expect(banner()).toMatch(/^Editing text:/);
    expect(document.documentElement.hasAttribute("data-copy-editing")).toBe(true);
    pressAltE();
    expect(banner()).toBeUndefined();
    expect(document.documentElement.hasAttribute("data-copy-editing")).toBe(false);
  });

  it("leaves clicks alone while edit mode is off", () => {
    const { title } = welcome({ saves: server({ status: 200 }) });
    click(title);
    expect(editable()).toEqual([]);
  });

  it("refuses text no catalogue id owns", () => {
    const { other } = welcome({ saves: server({ status: 200 }) });
    pressAltE();
    click(other);
    expect(editable()).toEqual([]);
    expect(banner()).toMatch(/^Not editable here/);
  });

  it("opens a clicked label for editing without running its button's handler", () => {
    const { skip } = welcome({ saves: server({ status: 200 }) });
    let pressed = 0;
    skip.parentElement?.addEventListener("click", () => {
      pressed += 1;
    });
    pressAltE();
    click(skip);
    expect(editable()).toEqual([skip]);
    expect(pressed).toBe(0);
    expect(banner()).toBe("Editing welcome.skip. Enter saves, Escape cancels.");
  });

  it("keeps the edit open on a click in the text or the banner, and cancels it on a click elsewhere", () => {
    const { title, other } = welcome({ saves: server({ status: 200 }) });
    pressAltE();
    click(title);
    click(title);
    expect(editable()).toEqual([title]);
    const bar = document.getElementById("copy-edit-banner");
    if (bar) click(bar);
    expect(editable()).toEqual([title]);
    title.textContent = "Typed words";
    click(other);
    expect(editable()).toEqual([]);
    expect(title.textContent).toBe(TITLE);
    expect(banner()).toBe("Edit cancelled: the text is unchanged.");
  });

  it("Escape cancels and restores the words", () => {
    const { title } = welcome({ saves: server({ status: 200 }) });
    pressAltE();
    click(title);
    title.textContent = "Typed words";
    press(title, { key: "Escape" });
    expect(editable()).toEqual([]);
    expect(title.textContent).toBe(TITLE);
  });

  it("Enter with unchanged words cancels without saving", async () => {
    const saves = server({ status: 200 });
    const { title } = welcome({ saves });
    pressAltE();
    click(title);
    press(title, { key: "Enter" });
    await settle();
    expect(saves.posts).toEqual([]);
    expect(editable()).toEqual([]);
  });

  it("Enter saves new words once, marks the text edited and closes the edit", async () => {
    const saves = server({ status: 200 });
    const { title } = welcome({ saves });
    pressAltE();
    click(title);
    title.textContent = " Your photos stay between friends ";
    press(title, { key: "Enter" });
    press(title, { key: "Enter" });
    await settle();
    expect(saves.posts).toEqual([
      { ids: ["intro_cards.no_server_in_the_middle"], text: "Your photos stay between friends" },
    ]);
    const shown = { text: title.textContent, edited: title.hasAttribute("data-copy-edited") };
    expect(shown).toEqual({ text: "Your photos stay between friends", edited: true });
    expect(editable()).toEqual([]);
    expect(banner()).toMatch(/^Saved intro_cards.no_server_in_the_middle/);
  });

  it("a refused save keeps the text in edit and names the server's error", async () => {
    const { title } = welcome({ saves: server({ status: 500, body: { error: "disk full" } }) });
    pressAltE();
    click(title);
    title.textContent = "Will not save";
    press(title, { key: "Enter" });
    await settle();
    expect(editable()).toEqual([title]);
    expect(banner()).toBe("Not saved (disk full). Fix the text and press Enter, or Escape.");
  });

  it("a failed request keeps the text in edit and says network error", async () => {
    const { title } = welcome({ saves: server({ status: 0 }) });
    pressAltE();
    click(title);
    title.textContent = "Will not save";
    press(title, { key: "Enter" });
    await settle();
    expect(editable()).toEqual([title]);
    expect(banner()).toMatch(/^Not saved \(network error\)/);
  });

  it("Alt+E off cancels the open edit", () => {
    const { title } = welcome({ saves: server({ status: 200 }) });
    pressAltE();
    click(title);
    title.textContent = "Typed words";
    pressAltE();
    expect(editable()).toEqual([]);
    expect(title.textContent).toBe(TITLE);
  });

  it("the returned stop removes its listeners", () => {
    welcome({ saves: server({ status: 200 }) });
    stopEditMode();
    pressAltE();
    expect(banner()).toBeUndefined();
  });
});
