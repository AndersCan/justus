// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vite-plus/test";
import { foldersActor, nameSeen } from "../machines/folders-machine";
import { render } from "lit-html";
import { settingsView } from "./settings";

const mounted: HTMLElement[] = [];

afterEach(() => {
  for (const host of mounted.splice(0)) {
    render(undefined, host);
    host.remove();
  }
});

function mountSettings(): { host: HTMLElement; field: () => HTMLInputElement | undefined } {
  const host = document.createElement("div");
  document.body.append(host);
  mounted.push(host);
  render(settingsView(), host);
  function field(): HTMLInputElement | undefined {
    return host.querySelector<HTMLInputElement>("form input") ?? undefined;
  }
  return { host, field };
}

test("Settings name field: off until the stored name loads, then shows it", async () => {
  const { field } = mountSettings();
  await vi.waitFor(() => expect(field()).toBeDefined());
  expect({ value: field()?.value, disabled: field()?.disabled }).toEqual({
    value: "",
    disabled: true,
  });
  foldersActor.send(nameSeen.create({ name: "Ben" }));
  await vi.waitFor(() => expect(field()?.value).toBe("Ben"));
  expect({ value: field()?.value, disabled: field()?.disabled }).toEqual({
    value: "Ben",
    disabled: false,
  });
});

test("Settings name field: a re-render keeps the name the user typed", async () => {
  const { host, field } = mountSettings();
  foldersActor.send(nameSeen.create({ name: "Dee" }));
  await vi.waitFor(() => expect(field()?.value).toBe("Dee"));
  const input = field();
  if (input === undefined) throw new Error("settings name field not rendered");
  input.value = "Ben";
  render(settingsView(), host);
  expect(input.value).toBe("Ben");
});

test("Settings name field: Save shows only while the name differs from the saved one", async () => {
  const { host, field } = mountSettings();
  foldersActor.send(nameSeen.create({ name: "Eva" }));
  await vi.waitFor(() => expect(field()?.value).toBe("Eva"));
  const input = field();
  if (input === undefined) throw new Error("settings name field not rendered");
  function isSaveHidden() {
    return host.querySelector("[data-save-name]")?.classList.contains("hidden");
  }
  expect(isSaveHidden()).toBe(true);
  input.value = "Eve";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  expect(isSaveHidden()).toBe(false);
  host.querySelector<HTMLElement>("[data-save-name]")?.focus();
  foldersActor.send(nameSeen.create({ name: "Eve" }));
  await vi.waitFor(() => expect(isSaveHidden()).toBe(true));
  // The button that had the focus is gone.
  expect(document.activeElement).toBe(field());
});
