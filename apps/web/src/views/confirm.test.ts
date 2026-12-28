// @vitest-environment happy-dom
import { afterEach, expect, test } from "vite-plus/test";

import { confirmAction, confirmWithCheckbox, showNotice } from "./confirm";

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
