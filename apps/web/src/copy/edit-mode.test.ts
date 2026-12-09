// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { copy } from "./copy";
import { startEditMode } from "./edit-mode";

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
