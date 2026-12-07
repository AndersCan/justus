// @vitest-environment happy-dom
import { expect, test, vi } from "vite-plus/test";
import { nothing, render } from "lit-html";

vi.mock("../gateway", () => {
  const any = (): unknown =>
    new Proxy(() => {}, {
      get: (_t, key) => (key === "then" ? undefined : any()),
      apply: () => Promise.resolve([undefined, {}]),
    });
  const friends = {
    list: vi.fn<() => Promise<unknown>>(() => Promise.resolve([undefined, { friends: [] }])),
    words: vi.fn<() => Promise<unknown>>(() => Promise.resolve([undefined, { words: "" }])),
    add: vi.fn<() => void>(),
    remove: vi.fn<() => void>(),
  };
  return { gateway: new Proxy({}, { get: (_t, k) => (k === "friends" ? friends : any()) }) };
});

// Unmount through lit so the field's ref clears the draft; removing the host alone leaves it behind.
function unmount(host: HTMLElement) {
  render(nothing, host);
  host.remove();
}

function fieldIn(host: HTMLElement): HTMLInputElement {
  const found = host.querySelector<HTMLInputElement>("input[autocomplete='name']");
  if (!found) throw new Error("the settings name field is not rendered");
  return found;
}

test("Settings name: a name that arrives while the field is focused does not replace the field", async () => {
  const { settingsView } = await import("./settings");
  const { foldersActor, nameSeen } = await import("../machines/folders-machine");
  const host = document.createElement("div");
  document.body.append(host);
  render(settingsView(), host);
  await vi.waitFor(() => fieldIn(host), { timeout: 5000 });
  const field = fieldIn(host);

  // The person focuses the empty field; the device's name arrives from sync before they type.
  field.focus();
  foldersActor.send(nameSeen.create({ name: "BenDevice-3767" }));
  await vi.waitFor(
    () => expect(host.querySelector(".ui-avatar-lg")?.textContent?.trim()).toBe("BE"),
    { timeout: 5000 },
  );
  expect(field.value).toBe("");

  // They type; another name arriving while they type keeps what they typed.
  field.value = "Ada";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  foldersActor.send(nameSeen.create({ name: "BenDevice-3767" }));
  foldersActor.send(nameSeen.create({ name: "Ben" }));
  await vi.waitFor(
    () => expect(host.querySelector(".ui-avatar-lg")?.textContent?.trim()).toBe("BE"),
    { timeout: 5000 },
  );
  expect(field.value).toBe("Ada");
  unmount(host);
});

async function mountSettingsWithName(name: string) {
  const { settingsView } = await import("./settings");
  const { foldersActor, nameSeen } = await import("../machines/folders-machine");
  const host = document.createElement("div");
  document.body.append(host);
  render(settingsView(), host);
  await vi.waitFor(() => fieldIn(host), { timeout: 5000 });
  foldersActor.send(nameSeen.create({ name }));
  await vi.waitFor(
    () =>
      expect(host.querySelector(".ui-avatar-lg")?.textContent?.trim()).toBe(
        name.slice(0, 2).toUpperCase(),
      ),
    { timeout: 5000 },
  );
  return { host, field: fieldIn(host), foldersActor, nameSeen };
}

test("Settings name: a field left without typing shows the next name that arrives", async () => {
  const { host, field, foldersActor, nameSeen } = await mountSettingsWithName("Dee");
  field.focus();
  field.blur();
  foldersActor.send(nameSeen.create({ name: "Eli" }));
  await vi.waitFor(() => expect(field.value).toBe("Eli"), { timeout: 5000 });
  unmount(host);
});

test("Settings name: a focus event starts the draft, so a name arriving after it does not replace the field", async () => {
  const { host, field, foldersActor, nameSeen } = await mountSettingsWithName("Dee");
  field.dispatchEvent(new Event("focus"));
  foldersActor.send(nameSeen.create({ name: "Eli" }));
  await vi.waitFor(
    () => expect(host.querySelector(".ui-avatar-lg")?.textContent?.trim()).toBe("EL"),
    { timeout: 5000 },
  );
  expect(field.value).toBe("Dee");
  unmount(host);
});

test("Settings name: a typed draft survives blur, so a later name does not replace it", async () => {
  const { host, field, foldersActor, nameSeen } = await mountSettingsWithName("Dee");
  field.focus();
  field.value = "Ada";
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.blur();
  foldersActor.send(nameSeen.create({ name: "Eli" }));
  await vi.waitFor(
    () => expect(host.querySelector(".ui-avatar-lg")?.textContent?.trim()).toBe("EL"),
    { timeout: 5000 },
  );
  expect(field.value).toBe("Ada");
  unmount(host);
});
