// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vite-plus/test";
import { startEditMode, type Timer } from "./edit-mode";
import { copy } from "./copy";

const TITLE = copy("intro_cards.no_server_in_the_middle");

interface Answer {
  /** 0 fails the request, as a network error does. */
  status: number;
  body?: string;
  /** Ids the edits file already holds, answered to the editor's first read. */
  edited?: string[];
}

interface Saves {
  /** The JSON bodies the page posted. */
  posts: unknown[];
  fetch: typeof fetch;
}

/** The edits file the dev server answers a read with. */
function editsFile(ids: string[]): string {
  const edits = Object.fromEntries(ids.map((id) => [id, { old: "old words", new: "new words" }]));
  return JSON.stringify({ version: 1, edits });
}

/** A dev server that answers every save the same way. */
function server(answer: Answer): Saves {
  const posts: unknown[] = [];
  function fetchFake(_url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    if (init?.method !== "POST") {
      return Promise.resolve(new Response(editsFile(answer.edited ?? []), { status: 200 }));
    }
    posts.push(JSON.parse(String(init.body)));
    if (answer.status === 0) return Promise.reject(new TypeError("Failed to fetch"));
    return Promise.resolve(new Response(answer.body ?? "{}", { status: answer.status }));
  }
  return { posts, fetch: fetchFake };
}

/** Timers the page asked for, run by hand. */
const timers: Timer[] = [];

function later(timer: Timer): void {
  timers.push(timer);
}

let stopEditMode = (): void => undefined;

afterEach(() => {
  stopEditMode();
  timers.splice(0);
  document.body.replaceChildren();
});

function find(selector: string): HTMLElement {
  const element = document.body.querySelector<HTMLElement>(selector);
  if (!element) throw new Error(`${selector} did not render`);
  return element;
}

interface Page {
  title: HTMLElement;
  skip: HTMLElement;
  other: HTMLElement;
  /** How many times the Skip button's own click handler ran. */
  skipped: () => number;
}

/** Welcome's intro title, a Skip button whose label is a `t()` span, and text no id owns. */
function welcome(saves: Saves): Page {
  document.body.innerHTML = `<h1>${TITLE}</h1>
    <button><span data-copy-id="welcome.skip">Skip</span></button>
    <p>Not a catalogue sentence</p>`;
  let skipped = 0;
  find("button").addEventListener("click", () => {
    skipped += 1;
  });
  stopEditMode = startEditMode({ fetch: saves.fetch, later });
  return {
    title: find("h1"),
    skip: find("[data-copy-id]"),
    other: find("p"),
    skipped: () => skipped,
  };
}

function pressAltE(): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", altKey: true }));
}

interface Fire {
  type: string;
}

/** Fires a mouse event; true when the page let it through (not prevented). */
function fire(element: Element, options: Fire): boolean {
  return element.dispatchEvent(new MouseEvent(options.type, { bubbles: true, cancelable: true }));
}

function click(element: Element): void {
  fire(element, { type: "click" });
}

interface Key {
  key: string;
  shiftKey?: boolean;
}

/** Presses a key in `element`; true when the page let it through (not prevented). */
function press(element: Element, options: Key): boolean {
  const init = { key: options.key, shiftKey: options.shiftKey, bubbles: true, cancelable: true };
  return element.dispatchEvent(new KeyboardEvent("keydown", init));
}

function message(): string | undefined {
  return document.querySelector("[data-copy-edit-message]")?.textContent ?? undefined;
}

function banner(): HTMLElement | undefined {
  return document.getElementById("copy-edit-banner") ?? undefined;
}

function hovered(): Element[] {
  return Array.from(document.querySelectorAll("[data-copy-hover]"));
}

function editable(): Element[] {
  return Array.from(document.querySelectorAll("[contenteditable]"));
}

function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("startEditMode", () => {
  it("marks the page once started and unmarks it on stop", () => {
    welcome(server({ status: 200 }));
    expect(document.documentElement.hasAttribute("data-copy-editor")).toBe(true);
    stopEditMode();
    expect(document.documentElement.hasAttribute("data-copy-editor")).toBe(false);
  });

  it("starts off; Alt+E shows the banner, and again hides it", () => {
    welcome(server({ status: 200 }));
    expect(banner()).toBeUndefined();
    pressAltE();
    expect(banner()?.textContent).toBe(
      "Editing text. Click any text to change it. Alt+E to stop. ",
    );
    expect(document.documentElement.hasAttribute("data-copy-editing")).toBe(true);
    pressAltE();
    expect(banner()).toBeUndefined();
    expect(document.documentElement.hasAttribute("data-copy-editing")).toBe(false);
  });

  it("leaves clicks alone while edit mode is off", () => {
    const page = welcome(server({ status: 200 }));
    click(page.skip);
    expect({ editable: editable(), skipped: page.skipped() }).toEqual({ editable: [], skipped: 1 });
  });

  it("swallows presses outside the banner and lets the banner's through", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    const bar = banner();
    if (!bar) throw new Error("no banner");
    expect([fire(page.other, { type: "mousedown" }), fire(bar, { type: "mousedown" })]).toEqual([
      false,
      true,
    ]);
  });

  it("refuses text no catalogue id owns, and clears the message after 3 s", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.other);
    expect(editable()).toEqual([]);
    expect(message()).toBe(
      "This text has a blank in it or isn't in the catalogue. Edit it in the copy-review session.",
    );
    expect(timers.map((timer) => timer.ms)).toEqual([3000]);
    for (const timer of timers) timer.run();
    expect(message()).toBe("");
  });

  it("keeps a newer message when an older one's timer runs", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.other);
    click(page.title);
    page.title.textContent = "  ";
    press(page.title, { key: "Enter" });
    timers[0]?.run();
    expect(message()).toBe(
      "Text can't be empty. Type something, or press Escape to keep the old text.",
    );
  });

  it("opens a clicked label for editing without running its button's handler", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.skip);
    expect({ editable: editable(), skipped: page.skipped() }).toEqual({
      editable: [page.skip],
      skipped: 0,
    });
  });

  it("a second click inside an open Skip label (to move the caret) does not run Skip's handler", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.skip); // opens the edit, Skip held
    click(page.skip); // caret move inside the label
    expect(page.skipped()).toBe(0);
  });

  it("a click on the button holding the open label (Space in it) keeps the edit and does not skip", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.skip);
    click(find("button"));
    expect({ editable: editable(), skipped: page.skipped() }).toEqual({
      editable: [page.skip],
      skipped: 0,
    });
  });

  it("cancels the open edit on a click elsewhere and restores the words", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Typed words";
    click(page.other);
    expect({ editable: editable(), title: page.title.textContent, message: message() }).toEqual({
      editable: [],
      title: TITLE,
      message: "Cancelled. Nothing changed.",
    });
  });

  it("Escape cancels and restores the words", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Typed words";
    press(page.title, { key: "Escape" });
    expect({ editable: editable(), title: page.title.textContent }).toEqual({
      editable: [],
      title: TITLE,
    });
  });

  it("leaving the text cancels the edit, as Escape does", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Typed words";
    page.title.dispatchEvent(new FocusEvent("blur"));
    expect({ editable: editable(), title: page.title.textContent }).toEqual({
      editable: [],
      title: TITLE,
    });
  });

  it("Escape restores the words when typing split the text node", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.append(document.createTextNode(" pasted words"));
    press(page.title, { key: "Escape" });
    expect(page.title.textContent).toBe(TITLE);
  });

  it("lets other keys type, and keeps every key from the app", () => {
    const page = welcome(server({ status: 200 }));
    let reached = 0;
    document.body.addEventListener("keydown", () => {
      reached += 1;
    });
    pressAltE();
    click(page.title);
    expect({ typed: press(page.title, { key: "a" }), reached }).toEqual({
      typed: true,
      reached: 0,
    });
  });

  type ExecArgs = [command: string, showUI: boolean, value: string];

  it("a Space typed into a button's label is typed by the editor, not left to the button", () => {
    const page = welcome(server({ status: 200 }));
    const typed: string[] = [];
    function stub(...args: ExecArgs): boolean {
      typed.push(args[2]);
      return true;
    }
    // happy-dom has no execCommand, so the stub is defined on the document and removed after.
    Object.defineProperty(document, "execCommand", { value: stub, configurable: true });
    try {
      pressAltE();
      click(page.skip);
      expect({
        kept: press(page.skip, { key: " " }),
        typed,
        letter: press(page.skip, { key: "a" }),
      }).toEqual({ kept: false, typed: [" "], letter: true });
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("Shift+Enter neither saves nor adds a line", async () => {
    const saves = server({ status: 200 });
    const page = welcome(saves);
    pressAltE();
    click(page.title);
    page.title.textContent = "New words";
    expect(press(page.title, { key: "Enter", shiftKey: true })).toBe(false);
    await settle();
    expect({ posts: saves.posts, editable: editable() }).toEqual({
      posts: [],
      editable: [page.title],
    });
  });

  it("Enter with nothing typed keeps the edit open and says so", async () => {
    const saves = server({ status: 200 });
    const page = welcome(saves);
    pressAltE();
    click(page.title);
    page.title.textContent = "  ";
    press(page.title, { key: "Enter" });
    await settle();
    expect({ posts: saves.posts, editable: editable(), message: message() }).toEqual({
      posts: [],
      editable: [page.title],
      message: "Text can't be empty. Type something, or press Escape to keep the old text.",
    });
  });

  it("Enter with unchanged words closes without saving", async () => {
    const saves = server({ status: 200 });
    const page = welcome(saves);
    pressAltE();
    click(page.title);
    press(page.title, { key: "Enter" });
    await settle();
    expect({ posts: saves.posts, editable: editable(), message: message() }).toEqual({
      posts: [],
      editable: [],
      message: "No change.",
    });
  });

  it("Enter saves new words once, marks the text edited and closes the edit", async () => {
    const saves = server({ status: 200 });
    const page = welcome(saves);
    pressAltE();
    click(page.title);
    page.title.textContent = " Your photos stay between friends ";
    press(page.title, { key: "Enter" });
    press(page.title, { key: "Enter" });
    await settle();
    const shown = {
      text: page.title.textContent,
      edited: page.title.hasAttribute("data-copy-edited"),
      editable: editable(),
      message: message(),
    };
    expect({ posts: saves.posts, shown }).toEqual({
      posts: [
        { ids: ["intro_cards.no_server_in_the_middle"], text: "Your photos stay between friends" },
      ],
      shown: {
        text: "Your photos stay between friends",
        edited: true,
        editable: [],
        message: 'Saved: "Your photos stay between friends"',
      },
    });
    expect(timers.map((timer) => timer.ms)).toEqual([2000]);
  });

  it("words shared by several ids are saved under each", async () => {
    const saves = server({ status: 200 });
    welcome(saves);
    const shared = copy("albums.checking_the_link");
    document.body.insertAdjacentHTML("beforeend", `<p id="shared">${shared}</p>`);
    pressAltE();
    const element = find("#shared");
    click(element);
    element.textContent = "Onward";
    press(element, { key: "Enter" });
    await settle();
    expect({ posts: saves.posts, message: message() }).toEqual({
      posts: [
        { ids: ["join_request.checking_the_link", "albums.checking_the_link"], text: "Onward" },
      ],
      message: 'Saved in 2 places: "Onward"',
    });
  });

  it("a just-saved text can be edited again", async () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Your photos stay between friends";
    press(page.title, { key: "Enter" });
    await settle();
    expect(editable()).toEqual([]);
    click(page.title);
    expect(editable()).toEqual([page.title]);
  });

  it("a 500 with a non-JSON body says why and leaves Escape working", async () => {
    const page = welcome(server({ status: 500, body: "<html>Internal Server Error</html>" }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Will not save";
    press(page.title, { key: "Enter" });
    await settle();
    await settle();
    expect(message()).toBe(
      "Couldn't save this edit. Your text is still here. Press Enter to try again.",
    );
    press(page.title, { key: "Escape" });
    expect(editable()).toEqual([]);
    expect(page.title.textContent).toBe(TITLE);
  });

  it("a failed request keeps the typed text in edit", async () => {
    const page = welcome(server({ status: 0 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Will not save";
    press(page.title, { key: "Enter" });
    await settle();
    expect({ editable: editable(), title: page.title.textContent }).toEqual({
      editable: [page.title],
      title: "Will not save",
    });
  });

  it("words typed while a save is in flight are not silently thrown away", async () => {
    let answer = (_response: Response): void => undefined;
    const pending = new Promise<Response>((resolve) => {
      answer = resolve;
    });
    const page = welcome({ posts: [], fetch: () => pending });
    pressAltE();
    click(page.title);
    page.title.textContent = "Later";
    press(page.title, { key: "Enter" });
    const during = {
      typed: press(page.title, { key: "o" }),
      escaped: press(page.title, { key: "Escape" }),
      editable: editable(),
      clicked: fire(page.other, { type: "click" }),
    };
    pressAltE();
    page.title.dispatchEvent(new FocusEvent("blur"));
    const blurred = message();
    answer(new Response("{}", { status: 200 }));
    await settle();
    expect({
      during,
      blurred,
      after: page.title.textContent,
      open: banner() !== undefined,
    }).toEqual({
      during: { typed: false, escaped: false, editable: [], clicked: false },
      blurred: "",
      after: "Later",
      open: true,
    });
  });

  it("Alt+E off cancels the open edit", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Typed words";
    pressAltE();
    expect({ editable: editable(), title: page.title.textContent }).toEqual({
      editable: [],
      title: TITLE,
    });
  });

  it("the returned stop removes its listeners", () => {
    welcome(server({ status: 200 }));
    stopEditMode();
    pressAltE();
    expect(banner()).toBeUndefined();
  });

  it("a press on the button holding the open label keeps the edit and the focus", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.skip);
    const button = find("button");
    expect({
      pressed: fire(button, { type: "mousedown" }),
      editable: editable(),
      message: message(),
    }).toEqual({ pressed: false, editable: [page.skip], message: "" });
  });

  it("a click on a button's padding edits its label, not the whole button", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(find("button"));
    expect(editable()).toEqual([page.skip]);
  });

  it("marks text the edits file already holds once edit mode is on", async () => {
    const page = welcome(server({ status: 200, edited: ["intro_cards.no_server_in_the_middle"] }));
    await settle();
    expect(page.title.hasAttribute("data-copy-edited")).toBe(false);
    pressAltE();
    const marked = Array.from(document.querySelectorAll("[data-copy-edited]"));
    expect(marked).toEqual([page.title]);
  });

  it("marks saved text when the edits file answers after edit mode is on", async () => {
    const page = welcome(server({ status: 200, edited: ["welcome.skip"] }));
    pressAltE();
    await settle();
    expect(Array.from(document.querySelectorAll("[data-copy-edited]"))).toEqual([page.skip]);
  });

  it("marks nothing when the edits file cannot be read", async () => {
    welcome({ posts: [], fetch: () => Promise.resolve(new Response("not json")) });
    pressAltE();
    await settle();
    expect(document.querySelectorAll("[data-copy-edited]")).toHaveLength(0);
  });

  it("outlines only text a click would edit, and only in edit mode", () => {
    const page = welcome(server({ status: 200 }));
    fire(page.title, { type: "mouseover" });
    const off = hovered();
    pressAltE();
    fire(page.title, { type: "mouseover" });
    const onTitle = hovered();
    fire(page.other, { type: "mouseover" });
    expect({ off, onTitle, onOther: hovered() }).toEqual({
      off: [],
      onTitle: [page.title],
      onOther: [],
    });
  });

  it("keeps the edit when the window, not the text, loses focus", () => {
    const page = welcome(server({ status: 200 }));
    pressAltE();
    click(page.title);
    page.title.textContent = "Typed words";
    const hasFocus = document.hasFocus.bind(document);
    document.hasFocus = () => false;
    page.title.dispatchEvent(new FocusEvent("blur"));
    document.hasFocus = hasFocus;
    expect(editable()).toEqual([page.title]);
  });

  it("swallows pointerdown, auxclick and submit outside the banner", () => {
    welcome(server({ status: 200 }));
    document.body.insertAdjacentHTML("beforeend", "<form><p>Not a catalogue sentence</p></form>");
    pressAltE();
    const reached: string[] = [];
    for (const type of ["pointerdown", "auxclick", "submit"]) {
      document.body.addEventListener(type, () => reached.push(type));
    }
    const inForm = find("form p");
    inForm.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    inForm.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true }));
    find("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(reached).toEqual([]);
  });

  it("words saved in several places stay owned by every id on the next edit", async () => {
    const saves = server({ status: 200 });
    welcome(saves);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<p id="a">${copy("albums.checking_the_link")}</p>`,
    );
    pressAltE();
    const shared = find("#a");
    click(shared);
    shared.textContent = "Onward";
    press(shared, { key: "Enter" });
    await settle();
    click(shared);
    shared.textContent = "Onward again";
    press(shared, { key: "Enter" });
    await settle();
    const ids = ["join_request.checking_the_link", "albums.checking_the_link"];
    expect(saves.posts).toEqual([
      { ids, text: "Onward" },
      { ids, text: "Onward again" },
    ]);
  });
});
