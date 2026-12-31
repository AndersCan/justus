// @vitest-environment happy-dom
import type { ComputersSummary, DeletedPhotoKept, OwnComputer } from "@justus/core";
import { html, render } from "lit-html";
import { beforeEach, expect, test, vi } from "vite-plus/test";

const CODE = { secret: "c0".repeat(32), computer: "0c".repeat(32), name: "Home Mac" };
const HOME_MAC: OwnComputer = {
  identity: CODE.computer,
  name: "Home Mac",
  isOnline: true,
  saves: { photosLeft: 42, albumsLeft: 0 },
};
const ANDERS = { identity: "0a".repeat(32), name: "Anders", isShutOut: false };

const BEACH: DeletedPhotoKept = {
  id: "beach",
  album: "Garden",
  isVideo: false,
  thumbUrl: "http://127.0.0.1/beach.jpg",
  endsAt: Date.now() + 11.5 * 24 * 60 * 60_000,
};
const CLIP: DeletedPhotoKept = {
  id: "clip",
  album: "Garden",
  isVideo: true,
  endsAt: Date.now() + 1,
};

/** The backend of one device, as far as its person's computers go. */
const backend = vi.hoisted(() => ({
  summary: {},
  calls: [] as unknown[][],
  /** What this computer says it did. */
  did: {},
  isSilent: false,
  /** How many of the photos could not be saved. */
  failed: 0,
  /** Whether this is the phone app, and whether its person unlocks the phone when asked. */
  isPhoneApp: false,
  isUnlocked: false,
  /** What adding a computer answers, when that takes a while. */
  adding: undefined as Promise<unknown> | undefined,
}));

vi.mock("../../utils/is-store-app", async (original) => ({
  ...(await original<typeof import("../../utils/is-store-app")>()),
  isStoreApp: () => backend.isPhoneApp,
}));

function done(name: string, ...args: unknown[]) {
  backend.calls.push([name, ...args]);
  if (backend.isSilent) return Promise.reject(new Error("timed out"));
  return Promise.resolve([null, backend.summary]);
}

vi.mock("../../gateway", () => ({
  gateway: {
    list: () => Promise.resolve([null, { photos: [] }]),
    lock: {
      confirm: () => Promise.resolve([null, { available: true, confirmed: backend.isUnlocked }]),
    },
    computers: {
      read: () => Promise.resolve([null, backend.summary]),
      add: (code: unknown) => backend.adding ?? done("add", code),
      stopAdding: () => done("stopAdding"),
      showCode: () => done("showCode"),
      hideCode: () => done("hideCode"),
      rename: (computer: unknown) => done("rename", computer),
      shutOut: (identity: string) => done("shutOut", identity),
      startOver: (isWanted: boolean) => done("startOver", isWanted),
      activity: () => Promise.resolve([null, backend.did]),
      deletedPhotos: () => Promise.resolve([null, { photos: [BEACH, CLIP] }]),
      saveDeleted(ids?: string[]) {
        backend.calls.push(["saveDeleted", ids]);
        return Promise.resolve([null, { saved: 1, failed: backend.failed }]);
      },
    },
  },
}));

const { homeComputersRow, homeComputersView } = await import("../home-computers");
const { addComputerSheet } = await import("./add-computer-sheet");
const { computerSheet } = await import("./computer-sheet");
const {
  addComputerActor,
  computerCodeActor,
  readOwnComputers,
  shutOutComputer,
  startOwnComputers,
} = await import("../../machines/own-computer/own-computers");
const { deletedPhotosActor, startDeletedPhotos } =
  await import("../../machines/deleted-photos/deleted-photos");
const { unlessSomebodys } = await import("./unless-somebodys");
const { open } = await import("../../machines/router-machine");
const { openLinkFromOutside } = await import("../../machines/friend-link/friend-links");
const { buildComputerLink } = await import("@justus/core");

const { gallery } = await import("../../machines/gallery-machine");

const albums = document.createElement("div");

startOwnComputers();
startDeletedPhotos();
gallery.load();
render(
  html`<nav>${homeComputersRow()}</nav>
    <main>${homeComputersView()}</main>
    ${addComputerSheet()} ${computerSheet()}`,
  document.body,
);

beforeEach(() => {
  backend.calls.length = 0;
});

/** The backend says how the computers stand. */
async function backendSays(summary: Partial<ComputersSummary>): Promise<void> {
  backend.summary = { isComputer: false, computers: [], ...summary };
  await readOwnComputers();
}

async function settled(): Promise<void> {
  await addComputerActor.settled();
  await computerCodeActor.settled();
  await deletedPhotosActor.settled();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function textOf(selector: string): string {
  const text = document.querySelector(selector)?.textContent ?? "";
  return text.replace(/\s+/g, " ").trim();
}

function tap(label: string): void {
  const all = [...document.querySelectorAll("button")];
  const button = all.findLast((each) => each.textContent?.trim() === label);
  if (button === undefined) throw new Error(`no button ${label}`);
  button.click();
}

test("a computer's link is asked about, looked for, and ends as added", async () => {
  await backendSays({});
  openLinkFromOutside(buildComputerLink(CODE));
  expect(textOf("dialog h3")).toBe("Add Home Mac?");
  backend.summary = {
    isComputer: false,
    computers: [],
    adding: { ...CODE, state: "reaching" },
  };
  tap("Add Home Mac");
  await settled();
  expect(textOf("dialog h3")).toBe("Looking for Home Mac");
  tap("Keep looking");
  await readOwnComputers();
  expect(textOf("[data-adding-computer]")).toContain("Looking for Home Mac");
  expect(document.querySelector("[data-add-computer]")).toBeNull();
  await backendSays({ computers: [HOME_MAC], adding: { ...CODE, state: "added" } });
  expect(textOf("dialog h3")).toBe("Added Home Mac");
  backend.summary = { isComputer: false, computers: [HOME_MAC] };
  tap("Close");
  await settled();
  expect(textOf("dialog h3")).toBe("");
  expect(backend.calls).toEqual([["add", CODE], ["stopAdding"]]);
});

test("each step of adding a computer gets focus when the button before it goes", async () => {
  await backendSays({});
  tap("Add a computer");
  await settled();
  const link = document.querySelector<HTMLInputElement>("#computer-link");
  if (link === null) throw new Error("no link field");
  link.focus();
  link.value = buildComputerLink(CODE);
  link.dispatchEvent(new Event("input"));
  await settled();
  expect(document.activeElement?.textContent).toBe("Add Home Mac?");
  backend.summary = { isComputer: false, computers: [], adding: { ...CODE, state: "reaching" } };
  const add = [...document.querySelectorAll("button")].find((each) => {
    return each.textContent?.trim() === "Add Home Mac";
  });
  add?.focus();
  add?.click();
  await settled();
  expect(document.activeElement?.textContent).toBe("Looking for Home Mac");
  document.querySelector<HTMLElement>("dialog [data-dismiss]")?.focus();
  await backendSays({ computers: [HOME_MAC], adding: { ...CODE, state: "added" } });
  await settled();
  expect(document.activeElement?.textContent).toBe("Added Home Mac");
  backend.summary = { isComputer: false, computers: [HOME_MAC] };
  tap("Close");
  await settled();
});

test("the row and the page say how much is left", async () => {
  await backendSays({ computers: [HOME_MAC] });
  await settled();
  expect(textOf("nav a")).toContain("42 photos left to save to Home Mac · Connected");
  const everything = { photosLeft: 0, albumsLeft: 0 };
  await backendSays({ computers: [{ ...HOME_MAC, isOnline: false, saves: everything }] });
  await settled();
  expect(textOf("[data-own-computer]")).toContain(
    "Home Mac Not connected Had everything when last connected",
  );
  expect(textOf("nav a")).toContain("Not connected · Had everything when last connected");
});

test.each([
  { notKept: 1, except: "except 1 original" },
  { notKept: 3, except: "except 3 originals" },
])("originals cleared on the computer are told: $notKept", async ({ notKept, except }) => {
  const saves = { photosLeft: 0, albumsLeft: 0, notKept };
  await backendSays({ computers: [{ ...HOME_MAC, saves }] });
  await settled();
  expect(textOf("nav a")).toContain(`Has everything ${except}`);
  expect(textOf("[data-own-computer]")).toContain(`Has everything ${except}`);
  await backendSays({ computers: [{ ...HOME_MAC, isOnline: false, saves }] });
  await settled();
  expect(textOf("nav a")).toContain(`Had everything ${except} when last connected`);
  await backendSays({ computers: [{ ...HOME_MAC, saves: { ...saves, photosLeft: 2 } }] });
  await settled();
  expect(textOf("nav a")).toContain("2 photos left to save to Home Mac");
});

test("a whole link pasted into the box is asked about without another tap", async () => {
  await backendSays({});
  tap("Add a computer");
  const input = document.querySelector<HTMLInputElement>("#computer-link");
  if (input === null) throw new Error("no link field");
  input.value = buildComputerLink(CODE);
  input.dispatchEvent(new Event("input"));
  await settled();
  expect(textOf("dialog h3")).toBe("Add Home Mac?");
  tap("Cancel");
});

test("no answer from the backend is told, and the computers are read again", async () => {
  await backendSays({ computers: [HOME_MAC] });
  vi.useFakeTimers();
  backend.isSilent = true;
  await expect(shutOutComputer(HOME_MAC)).resolves.toBeUndefined();
  expect(document.querySelector("[data-toast-host]")?.textContent).toContain(
    "Couldn't remove Home Mac. Try again.",
  );
  backend.isSilent = false;
  backend.summary = { isComputer: false, computers: [] };
  await vi.advanceTimersByTimeAsync(3_000);
  vi.useRealTimers();
  expect(document.querySelector("[data-own-computer]")).toBeNull();
});

test("a computer gets another name in its sheet", async () => {
  await backendSays({ computers: [HOME_MAC] });
  document.querySelector<HTMLElement>("[data-own-computer]")?.click();
  const input = document.querySelector<HTMLInputElement>("#computer-name");
  if (input === null) throw new Error("no name field");
  input.value = "Study";
  input.form?.requestSubmit();
  await settled();
  expect(backend.calls).toEqual([["rename", { identity: HOME_MAC.identity, name: "Study" }]]);
  await backendSays({});
  expect(textOf("dialog h3")).toBe("");
});

test("a pasted text that is no link of a computer says so", async () => {
  await backendSays({});
  tap("Add a computer");
  const input = document.querySelector<HTMLInputElement>("#computer-link");
  if (input === null) throw new Error("no link field");
  input.value = "hello";
  input.dispatchEvent(new Event("change"));
  await settled();
  expect(textOf("dialog [role=alert]")).toContain("This isn't a link from a computer.");
  tap("Close");
});

test("on somebody's computer no album is started, and Sharing says whose it is", async () => {
  await backendSays({ isComputer: true });
  render(
    html`${unlessSomebodys(() => html`<button>New album</button>`)}
      <section>${unlessSomebodys(() => html`Paste`, { instead: ({ name }) => html`${name}` })}</section>`,
    albums,
  );
  expect(albums.textContent).toContain("New album");
  await backendSays({ isComputer: true, owner: ANDERS });
  expect(albums.querySelector("button")).toBeNull();
  expect(albums.querySelector("section")?.textContent?.trim()).toBe("Anders");
  await backendSays({ isComputer: true });
});

test("a computer shows its code, then says whose it is", async () => {
  await backendSays({ isComputer: true });
  await settled();
  backend.summary = { isComputer: true, computers: [], code: { ...CODE, endsAt: 1 } };
  tap("Show code");
  await settled();
  expect(document.querySelector("[data-computer-code] svg")?.getAttribute("aria-label")).toBe(
    "QR code for adding this computer",
  );
  await backendSays({ isComputer: true, owner: ANDERS, computers: [HOME_MAC] });
  await settled();
  expect(textOf("[data-computer-owner]")).toBe(
    "This is Anders's computer. It saves every album Anders is in.",
  );
  expect(document.querySelector("[data-add-computer]")).toBeNull();
  await backendSays({ isComputer: true, owner: { ...ANDERS, name: "Anders J" } });
  expect(textOf("[data-computer-owner]")).toBe(
    "This is Anders J's computer. It saves every album Anders J is in.",
  );
  await backendSays({ isComputer: true, owner: { ...ANDERS, isShutOut: true } });
  expect(textOf("[data-computer-owner]")).toContain("Anders removed this computer.");
});

test("a computer that became somebody's before its code was made says whose it is at once", async () => {
  await backendSays({ isComputer: true });
  backend.summary = { isComputer: true, computers: [], owner: ANDERS };
  tap("Show code");
  await settled();
  expect(backend.calls).toEqual([["showCode"]]);
  expect(textOf("[data-computer-owner]")).toContain("This is Anders's computer.");
  expect(
    document.querySelector("[data-show-code]")?.closest("[data-new-phone-code]"),
  ).not.toBeNull();
  await backendSays({ isComputer: true });
});

/** Taps a button of the question. Its element is not loaded here, so the test says that it closed. */
async function answerQuestion(label: string): Promise<void> {
  tap(label);
  document.querySelector("wa-dialog")?.dispatchEvent(new Event("wa-after-hide"));
  await settled();
}

test("a computer starts over only after a yes, and says to open Justus again", async () => {
  const removed = { ...ANDERS, isShutOut: true };
  localStorage.setItem("justus:welcome-seen", "1");
  await backendSays({ isComputer: true, owner: removed });
  tap("Delete albums from this computer");
  expect(textOf("wa-dialog h3")).toBe("Delete albums from this computer?");
  await answerQuestion("Keep");
  expect(backend.calls).toEqual([]);
  backend.summary = {
    isComputer: true,
    computers: [],
    owner: { ...removed, willStartOver: true },
  };
  tap("Delete albums from this computer");
  await answerQuestion("Delete everything");
  expect(textOf("[data-reopen]")).toBe(
    "Nothing is deleted yet. Quit Justus and open it again to delete everything.",
  );
  expect(document.querySelector("[data-start-over]")).toBeNull();
  expect(localStorage.getItem("justus:welcome-seen")).toBeNull();
  backend.summary = { isComputer: true, computers: [], owner: removed };
  tap("Keep everything");
  await settled();
  expect(backend.calls).toEqual([
    ["startOver", true],
    ["startOver", false],
  ]);
  expect(document.querySelector("[data-start-over]")).not.toBeNull();
});

test("a computer shows what its person deleted, and saves it to the Downloads folder", async () => {
  await backendSays({ isComputer: true, owner: ANDERS, deletedPhotos: 2 });
  await settled();
  expect(textOf('[data-deleted-photo="beach"]')).toBe("Garden 12 days left Save");
  expect(textOf('[data-deleted-photo="clip"]')).toBe("Video Garden 1 day left Save");
  document.querySelector<HTMLElement>('[data-deleted-photo="beach"] button')?.click();
  await settled();
  expect(textOf("[data-toast-host]")).toContain("Saved to Downloads");
  expect(textOf('[data-deleted-photo="beach"]')).toBe("Garden 12 days left Saved");
  backend.failed = 1;
  tap("Save all to Downloads");
  expect(textOf("[data-save-all]")).toBe("Saving…");
  await settled();
  expect(textOf("[data-toast-host]")).toContain("Couldn't save everything. Try again.");
  expect(backend.calls).toEqual([
    ["saveDeleted", ["beach"]],
    ["saveDeleted", undefined],
  ]);
  await backendSays({ isComputer: true, owner: ANDERS });
  await settled();
  expect(document.querySelector("[data-deleted-photos]")).toBeNull();
});

test("a phone shows no deleted photos", async () => {
  await backendSays({ computers: [HOME_MAC] });
  await settled();
  expect(document.querySelector("[data-deleted-photos]")).toBeNull();
});

test("a computer is added only once the phone is unlocked", async () => {
  await backendSays({});
  backend.isPhoneApp = true;
  openLinkFromOutside(buildComputerLink(CODE));
  tap("Add Home Mac");
  await settled();
  expect(backend.calls).toEqual([]);
  expect(textOf("dialog h3")).toBe("Add Home Mac?");
  backend.isUnlocked = true;
  tap("Add Home Mac");
  await settled();
  expect(backend.calls).toEqual([["add", CODE]]);
  tap("Stop looking");
  await settled();
  backend.isPhoneApp = false;
});

test("a computer that is refused after the sheet was closed says so", async () => {
  await backendSays({});
  let refuse = () => {};
  backend.adding = new Promise((resolve) => {
    refuse = () => resolve([{ code: "justus.computers/is-owned", message: "" }, null]);
  });
  openLinkFromOutside(buildComputerLink(CODE));
  tap("Add Home Mac");
  await vi.waitFor(() => expect(textOf("dialog h3")).toBe("Looking for Home Mac"));
  tap("Keep looking");
  expect(textOf("dialog h3")).toBe("");
  refuse();
  await vi.waitFor(() => expect(textOf("dialog h3")).toBe("Couldn't add Home Mac"));
  expect(textOf("dialog [role=alert]")).toContain("This computer belongs to a phone.");
  tap("Close");
  await settled();
  backend.adding = undefined;
});

test("a computer the person stopped looking for says nothing when it is refused", async () => {
  await backendSays({});
  let refuse = () => {};
  backend.adding = new Promise((resolve) => {
    refuse = () => resolve([{ code: "justus.computers/is-owned", message: "" }, null]);
  });
  openLinkFromOutside(buildComputerLink(CODE));
  tap("Add Home Mac");
  await vi.waitFor(() => expect(textOf("dialog h3")).toBe("Looking for Home Mac"));
  tap("Stop looking");
  refuse();
  await settled();
  expect(textOf("dialog h3")).toBe("");
  backend.adding = undefined;
});

test("the sheet of a computer opens on its title, and Save comes with another name", async () => {
  const { ownComputers } = await import("../../machines/own-computer/own-computers");
  await backendSays({ computers: [HOME_MAC] });
  ownComputers.open(HOME_MAC.identity);
  await settled();
  expect(document.activeElement?.textContent?.trim()).toBe("Home Mac");
  const field = document.querySelector<HTMLInputElement>("#computer-name");
  if (field === null) throw new Error("no name field");
  const isSaveHidden = [" Home Mac", "Attic Mac", ""].map((name) => {
    field.value = name;
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return document.querySelector("[data-save-name]")?.classList.contains("hidden");
  });
  expect(isSaveHidden).toEqual([true, false, true]);
  ownComputers.close();
  await settled();
});

test("a sheet with a link field opens on its title, and Paste is not the loud button", async () => {
  const { addComputer } = await import("../../machines/own-computer/own-computers");
  await backendSays({});
  addComputer.open();
  await settled();
  expect(document.activeElement?.tagName).toBe("H3");
  expect(document.querySelector("dialog .ui-btn-primary")).toBeNull();
  addComputer.close();
  await settled();
});

test("somebody's computer says what it did once its page opens, and nothing of it once it was removed", async () => {
  const saved = { isPhoneConnected: true, saved: 52, asked: 0, latest: [] };
  backend.did = { activity: { ...saved, sent: { bytes: 0, people: [], others: 0 } } };
  open("/settings");
  await backendSays({ isComputer: true, owner: ANDERS });
  await settled();
  expect(textOf("[data-computer-activity]")).toBe("");
  open("/settings/computers");
  await settled();
  expect(textOf("[data-computer-activity]")).toContain("Photos and videos saved 52");
  await backendSays({ isComputer: true, owner: { ...ANDERS, isShutOut: true } });
  await settled();
  expect(textOf("[data-computer-activity]")).toBe("");
  open("/settings");
});
