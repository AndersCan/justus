// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";

import { deviceIdsActor } from "../machines/device-ids/device-ids";
import { idNotRead, idRead } from "../machines/device-ids/device-ids-machine";
import { confirmAction, confirmWithCheckbox, showNotice } from "./confirm";

const reads = vi.hoisted((): string[] => []);

vi.mock("../machines/device-ids/device-ids", async (importOriginal) => ({
  ...(await importOriginal()),
  readId: (identity: string) => {
    reads.push(identity);
    return Promise.resolve();
  },
}));

const buttons = () =>
  [...document.querySelectorAll("[slot=footer] button")].map((b) => b.textContent?.trim());

afterEach(() => {
  document.body.innerHTML = "";
});

test("the back-out button says Keep by default", () => {
  void confirmAction({ title: "Leave?", confirmLabel: "Leave" });
  expect(buttons()).toEqual(["Keep", "Leave"]);
});

test("a cancelLabel replaces Keep", () => {
  void confirmAction({
    title: "Make Nils a Viewer?",
    confirmLabel: "Make Viewer",
    cancelLabel: "Keep as Collaborator",
  });
  expect(buttons()).toEqual(["Keep as Collaborator", "Make Viewer"]);
});

const twoFrames = () =>
  new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

test("Keep has focus once the dialog is open, so Enter backs out", async () => {
  void confirmAction({ title: "Delete it?", confirmLabel: "Delete", tone: "danger" });
  await twoFrames();
  expect(document.activeElement?.textContent?.trim()).toBe("Keep");
});

test("a danger confirm is red, the default is the colour of main buttons", () => {
  void confirmAction({ title: "Delete it?", confirmLabel: "Delete", tone: "danger" });
  void confirmAction({ title: "Make Nils a Viewer?", confirmLabel: "Make Viewer" });
  const confirmButtons = [...document.querySelectorAll("[slot=footer] button:last-child")];
  expect(
    confirmButtons.map((b) => [
      b.textContent?.trim(),
      b.classList.contains("bg-danger-fg"),
      b.classList.contains("bg-action"),
    ]),
  ).toEqual([
    ["Delete", true, false],
    ["Make Viewer", false, true],
  ]);
});

test("Keep is described by the sheet's text and the confirm button by nothing", () => {
  void confirmAction({
    title: "Delete it?",
    detail: "It will be gone.",
    confirmLabel: "Delete",
    tone: "danger",
  });
  const [keep, confirm] = [...document.querySelectorAll("[slot=footer] button")];
  const id = keep?.getAttribute("aria-describedby") ?? "";
  expect(document.getElementById(id)?.textContent).toBe("It will be gone.");
  expect(confirm?.hasAttribute("aria-describedby")).toBe(false);
});

test("no detail, no description", () => {
  void confirmAction({ title: "Leave?", confirmLabel: "Leave" });
  expect(document.querySelector("[slot=footer] button")?.hasAttribute("aria-describedby")).toBe(
    false,
  );
});

function tickBox() {
  const box = document.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  box.checked = true;
  box.dispatchEvent(new Event("change", { bubbles: true }));
}

const withBox = {
  title: "Remove Ben?",
  confirmLabel: "Remove",
  checkboxLabel: "Also remove Ben from Summer",
  checkboxHint: "Ben's phone keeps its photos.",
};

test("the box starts unticked, is described by its hint, and Keep keeps focus", async () => {
  void confirmWithCheckbox(withBox);
  await twoFrames();
  const box = document.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  expect(box.checked).toBe(false);
  expect(document.getElementById(box.getAttribute("aria-describedby")!)?.textContent).toBe(
    "Ben's phone keeps its photos.",
  );
  expect(document.activeElement?.textContent?.trim()).toBe("Keep");
});

test("Remove with the box ticked says so; unticked it does not", async () => {
  const ticked = confirmWithCheckbox(withBox);
  tickBox();
  document.querySelector<HTMLButtonElement>("[slot=footer] button:last-child")!.click();
  document.querySelector("wa-dialog")!.dispatchEvent(new Event("wa-after-hide"));
  expect(await ticked).toEqual({ ok: true, checked: true });
  document.body.innerHTML = "";
  const plain = confirmWithCheckbox(withBox);
  document.querySelector<HTMLButtonElement>("[slot=footer] button:last-child")!.click();
  document.querySelector("wa-dialog")!.dispatchEvent(new Event("wa-after-hide"));
  expect(await plain).toEqual({ ok: true, checked: false });
});

test("Keep with the box ticked is not a removal", async () => {
  const kept = confirmWithCheckbox(withBox);
  tickBox();
  document.querySelector<HTMLButtonElement>("[slot=footer] button")!.click();
  document.querySelector("wa-dialog")!.dispatchEvent(new Event("wa-after-hide"));
  expect(await kept).toEqual({ ok: false, checked: false });
});

test("a box ticked and then unticked is unticked", async () => {
  const answer = confirmWithCheckbox(withBox);
  expect(document.querySelector("label")?.textContent?.trim()).toBe("Also remove Ben from Summer");
  tickBox();
  const box = document.querySelector<HTMLInputElement>("input[type=checkbox]")!;
  box.checked = false;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  document.querySelector<HTMLButtonElement>("[slot=footer] button:last-child")!.click();
  document.querySelector("wa-dialog")!.dispatchEvent(new Event("wa-after-hide"));
  expect(await answer).toEqual({ ok: true, checked: false });
});

test("a plain confirm has no box", () => {
  void confirmAction({ title: "Remove Ben?", confirmLabel: "Remove" });
  expect(document.querySelector("input[type=checkbox]")).toBeNull();
});

test("a notice has OK alone, in focus and described by its text", async () => {
  showNotice({ title: "Home can't be reached", detail: "It may not know yet." });
  await twoFrames();
  const ok = document.activeElement;
  const described = document.getElementById(ok?.getAttribute("aria-describedby") ?? "");
  expect([buttons(), ok?.textContent?.trim(), described?.textContent]).toEqual([
    ["OK"],
    "OK",
    "It may not know yet.",
  ]);
});

const BEN_ONE = "b1".repeat(32);
const BEN_TWO = "b2".repeat(32);

/** The text a person reads, with the line breaks of the markup folded into spaces. */
function shownText(element: Element | null | undefined): string | undefined {
  return element?.textContent?.replace(/\s+/g, " ").trim();
}

function askedWords() {
  return [...document.querySelectorAll("[data-asked-about]")].map((block) => shownText(block));
}

test("two people of one name are told apart by their words alone", () => {
  deviceIdsActor.send(idRead.create({ identity: BEN_ONE, id: "apple river cloud" }));
  deviceIdsActor.send(idRead.create({ identity: BEN_TWO, id: "stone maple lake" }));
  void confirmAction({
    title: "Remove Ben?",
    confirmLabel: "Remove",
    about: [{ identity: BEN_ONE, name: "Ben" }],
  });
  const first = askedWords();
  document.body.innerHTML = "";
  void confirmAction({
    title: "Remove Ben?",
    confirmLabel: "Remove",
    about: [{ identity: BEN_TWO, name: "Ben" }],
  });
  expect([first, askedWords()]).toEqual([
    ["Ben's ID apple river cloud"],
    ["Ben's ID stone maple lake"],
  ]);
});

test("the words that come after opening replace the wait", async () => {
  const identity = "c3".repeat(32);
  void confirmAction({
    title: "Remove?",
    confirmLabel: "Remove",
    about: [{ identity, name: "Cy" }],
  });
  expect(document.querySelector("[data-asked-about] [role=status]")).not.toBeNull();
  deviceIdsActor.send(idRead.create({ identity, id: "late words here" }));
  await Promise.resolve();
  expect(askedWords()).toEqual(["Cy's ID late words here"]);
});

test("a person without an identity shows that the ID could not be read", () => {
  void confirmAction({
    title: "Remove?",
    confirmLabel: "Remove",
    about: [{ identity: undefined, name: "" }],
  });
  expect(askedWords()).toEqual([
    "Their ID Couldn't read this ID yet. The app tries again for a short while. To check again, close this and open the question again.",
  ]);
});

test("an attempt that failed shows that the ID could not be read, until it is read", () => {
  const identity = "d4".repeat(32);
  deviceIdsActor.send(idNotRead.create({ identity }));
  void confirmAction({
    title: "Remove?",
    confirmLabel: "Remove",
    about: [{ identity, name: "Di" }],
  });
  expect(askedWords()).toEqual([
    "Di's ID Couldn't read this ID yet. The app tries again for a short while. To check again, close this and open the question again.",
  ]);
  deviceIdsActor.send(idRead.create({ identity, id: "words now" }));
  expect(askedWords()).toEqual(["Di's ID words now"]);
});

test("Keep is described by the detail and by each ID block", async () => {
  const identity = "e5".repeat(32);
  deviceIdsActor.send(idRead.create({ identity, id: "described words" }));
  void confirmAction({
    title: "Remove Ed?",
    detail: "He loses the albums.",
    confirmLabel: "Remove",
    about: [{ identity, name: "Ed" }],
  });
  await twoFrames();
  const keep = document.querySelector("[slot=footer] button");
  const described = (keep?.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => shownText(document.getElementById(id)));
  expect(described).toEqual(["He loses the albums.", "Ed's ID described words"]);
});

test("opening a question reads the ID of each person it is about", () => {
  reads.length = 0;
  void confirmAction({
    title: "Remove Ben?",
    confirmLabel: "Remove",
    about: [
      { identity: BEN_ONE, name: "Ben" },
      { identity: undefined, name: "" },
    ],
  });
  expect(reads).toEqual([BEN_ONE]);
});

test("a question with no about has no ID block", () => {
  void confirmAction({ title: "Leave?", confirmLabel: "Leave" });
  expect(document.querySelector("[data-asked-about]")).toBeNull();
});
