// @vitest-environment happy-dom
import {
  buildNewPhoneLink,
  type ComputerCode,
  type NewPhoneQuestion,
  type NewPhoneSummary,
  NewPhoneError,
} from "@justus/core";
import { html, render, type TemplateResult } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { copy } from "../../copy/copy";
import { linkEndText } from "../../utils/time";

const DAY = 24 * 60 * 60_000;
const CODE: ComputerCode = { secret: "c0".repeat(32), computer: "0c".repeat(32), name: "Home Mac" };
const ASKED: NewPhoneQuestion = {
  phone: "ph1",
  computer: "Home Mac",
  isFollowed: false,
  endsAt: Date.now() + 3 * DAY,
};

/** The backend of one device: what it says, and what each call answers. */
const backend = vi.hoisted(() => ({
  summary: {} as object,
  calls: [] as unknown[][],
  replies: {} as Record<string, [unknown, unknown] | Promise<[unknown, unknown]>>,
}));

function answerWith(name: string, args: unknown[]): Promise<[unknown, unknown]> {
  backend.calls.push([name, ...args]);
  return Promise.resolve(backend.replies[name] ?? [null, backend.summary]);
}

vi.mock("../../gateway", () => ({
  gateway: {
    folders: () => answerWith("folders", []),
    status: () => answerWith("status", []),
    lock: { confirm: () => Promise.reject(new Error("not a phone app")) },
    friends: {
      words: (identity: string) => {
        const head = identity.slice(0, 2);
        return Promise.resolve([undefined, { words: { theirs: `id of ${head}`, yours: "" } }]);
      },
      ownWords: () => Promise.resolve([undefined, { words: "own words" }]),
    },
    newPhone: {
      read: () => Promise.resolve([null, backend.summary]),
      showCode: () => answerWith("showCode", []),
      hideCode: () => answerWith("hideCode", []),
      bring: (code: unknown) => answerWith("bring", [code]),
      stopBringing: () => answerWith("stopBringing", []),
      answer: (said: unknown) => answerWith("answer", [said]),
      startOver: (isWanted: boolean) => answerWith("startOver", [isWanted]),
    },
  },
}));

type Machines = typeof import("../../machines/own-computer/new-phones");

/** The machines of the app that is loaded now; settled() waits for them. */
let machines: Machines | undefined;

interface LoadOptions {
  /** What the backend says when the phone starts. */
  summary?: Partial<NewPhoneSummary>;
  showAlbums?: (person: string) => void;
}

/** A fresh app with fresh machines, started as the backend says. */
async function load(options: LoadOptions = {}) {
  vi.resetModules();
  document.body.replaceChildren();
  backend.calls.length = 0;
  // Once an answer was seen, the backend forgets it.
  backend.replies = { stopBringing: [null, { questions: [] }] };
  backend.summary = { questions: [], ...options.summary };
  const started = await import("../../machines/own-computer/new-phones");
  const sheet = await import("./new-phone-sheet");
  const place = await import("./phone-place");
  const code = await import("./new-phone-code-part");
  started.startNewPhones({ showAlbums: options.showAlbums ?? (() => {}) });
  machines = started;
  await settled();
  return { started, sheet, place, code };
}

async function settled(): Promise<void> {
  if (machines !== undefined) {
    await machines.newPhoneActor.settled();
    await machines.newPhoneCodeActor.settled();
    await machines.phonePlaceActor.settled();
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function mount(view: TemplateResult): void {
  const box = document.createElement("div");
  document.body.append(box);
  render(view, box);
}

function textOf(selector: string): string {
  const text = document.querySelector(selector)?.textContent ?? "";
  return text.replace(/\s+/g, " ").trim();
}

/** The end of the wait as the page has it, with ordinary spaces. */
function endText(endsAt = 0): string {
  return linkEndText(endsAt).replace(/\s+/g, " ");
}

function hasButton(label: string): boolean {
  return [...document.querySelectorAll("button")].some(
    (each) => each.textContent?.trim() === label,
  );
}

function tap(label: string): void {
  const all = [...document.querySelectorAll("button")];
  const button = all.findLast((each) => each.textContent?.trim() === label);
  if (button === undefined) throw new Error(`no button ${label}`);
  button.click();
}

/** Types or pastes a link into the box of the sheet. */
function typeLink(text: string): void {
  const input = document.querySelector<HTMLInputElement>("#computer-link");
  if (input === null) throw new Error("no link field");
  input.value = text;
  input.dispatchEvent(new Event("input"));
}

/** Taps a button of the confirm question, then says that it closed. */
async function answerConfirm(label: string): Promise<void> {
  tap(label);
  document.querySelector("wa-dialog")?.dispatchEvent(new Event("wa-after-hide"));
  await settled();
}

beforeEach(() => {
  backend.calls.length = 0;
});

afterEach(() => {
  document.body.replaceChildren();
});

test("the welcome button opens the sheet", async () => {
  const app = await load();
  mount(html`${app.sheet.hadJustusButton()} ${app.sheet.newPhoneSheet()}`);
  document.querySelector<HTMLElement>("[data-had-justus]")?.click();
  await settled();
  expect(textOf("dialog h3")).toBe(copy("new_phone.get_back"));
});

test("a wrong link says so", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  document.querySelector<HTMLElement>("[data-had-justus]")?.remove();
  app.started.bringBack.open();
  await settled();
  const input = document.querySelector<HTMLInputElement>("#computer-link");
  if (input === null) throw new Error("no link field");
  input.value = "hello";
  input.dispatchEvent(new Event("change"));
  await settled();
  expect(textOf("dialog [role=alert]")).toBe(copy("new_phone.not_a_link"));
  expect(backend.calls).toEqual([]);
});

test("a good link typed in asks first and names the computer", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  app.started.bringBack.open();
  await settled();
  typeLink(buildNewPhoneLink(CODE));
  await settled();
  expect(textOf("dialog h3")).toBe(copy("new_phone.get_from", { name: "Home Mac" }));
  expect(backend.calls).toEqual([]);
});

test("agreeing calls bring", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  app.started.bringBack.open();
  await settled();
  typeLink(buildNewPhoneLink(CODE));
  await settled();
  backend.replies.bring = [null, { bringing: { ...CODE, state: "reaching" } }];
  tap(copy("new_phone.get_albums"));
  await settled();
  expect(backend.calls).toEqual([["bring", CODE]]);
  expect(textOf("dialog h3")).toBe(copy("own_computers.looking_for", { name: "Home Mac" }));
});

test("came shows the albums coming back, and closing shows them with the person", async () => {
  const showAlbums = vi.fn();
  const app = await load({ showAlbums });
  mount(app.sheet.newPhoneSheet());
  app.started.bringBack.open();
  await settled();
  typeLink(buildNewPhoneLink(CODE));
  await settled();
  backend.replies.bring = [null, { bringing: { ...CODE, state: "came", person: "Anders" } }];
  tap(copy("new_phone.get_albums"));
  await settled();
  expect(textOf("dialog h3")).toBe(copy("new_phone.coming_back"));
  tap(copy("invite.close"));
  await settled();
  expect(showAlbums).toHaveBeenCalledWith("Anders");
});

test("each refusal has its own text", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  const texts = {
    tooOld: copy("own_computers.code_too_old"),
    used: copy("new_phone.code_used"),
    notNew: copy("new_phone.not_new"),
    failed: copy("own_computers.failed"),
  };
  for (const [why, text] of Object.entries(texts)) {
    backend.summary = { questions: [], bringing: { ...CODE, state: why as "failed" } };
    await app.started.readNewPhone();
    await settled();
    expect(textOf("dialog [role=alert]")).toBe(text);
    tap(copy("invite.close"));
    await settled();
  }
});

test("only a failed one offers Try again", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  const tryAgain = copy("friend_link.try_again");
  for (const why of ["tooOld", "used", "notNew", "failed"] as const) {
    backend.summary = { questions: [], bringing: { ...CODE, state: why } };
    await app.started.readNewPhone();
    await settled();
    expect(hasButton(tryAgain)).toBe(why === "failed");
    tap(copy("invite.close"));
    await settled();
  }
});

test("the old phone is asked whether the new one is its own", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  expect(textOf("dialog h3")).toBe(copy("new_phone.is_it_yours"));
});

test("yes answers with the phone and that it is its own", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  backend.replies.answer = [null, { questions: [] }];
  document.querySelector<HTMLElement>("[data-is-mine]")?.click();
  // The unlock is asked first.
  await vi.waitFor(() => {
    expect(backend.calls).toEqual([["answer", { phone: "ph1", isMine: true }]]);
  });
});

test("no answers with the phone and that it is not its own", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  backend.replies.answer = [null, { questions: [] }];
  document.querySelector<HTMLElement>("[data-not-mine]")?.click();
  await settled();
  expect(backend.calls).toEqual([["answer", { phone: "ph1", isMine: false }]]);
});

test("not now leaves a notice that opens the question again", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(html`${app.place.newPhoneQuestionSheet()} ${app.place.phonePlaceNotice()}`);
  await settled();
  tap(copy("invite.not_now"));
  await settled();
  expect(textOf("[data-phone-notice] p")).toBe(
    copy("new_phone.will_replace_this", { name: "Home Mac", end: endText(ASKED.endsAt) }),
  );
  document.querySelector<HTMLElement>("[data-phone-notice] button")?.click();
  await settled();
  expect(textOf("dialog h3")).toBe(copy("new_phone.is_it_yours"));
});

test("a failed save says so and keeps the sheet", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  backend.replies.answer = [{ code: NewPhoneError.WRITE_FAILED, message: "" }, undefined];
  document.querySelector<HTMLElement>("[data-is-mine]")?.click();
  await settled();
  expect(textOf("dialog [role=alert]")).toBe(copy("new_phone.not_saved"));
  expect(document.querySelector("[data-is-mine]")).not.toBeNull();
});

test("a waiting new phone shows until when it can only look", async () => {
  const endsAt = Date.now() + 2 * DAY;
  const app = await load({
    summary: { cameBack: { computer: "Home Mac", state: "waiting", endsAt } },
  });
  mount(app.place.phonePlaceNotice());
  await settled();
  expect(textOf("[data-phone-notice]")).toBe(
    copy("new_phone.look_until", { end: endText(endsAt) }),
  );
});

test("a waiting new phone without an end says it waits for a yes", async () => {
  const app = await load({ summary: { cameBack: { computer: "Home Mac", state: "waiting" } } });
  mount(app.place.phonePlaceNotice());
  await settled();
  expect(textOf("[data-phone-notice]")).toBe(copy("new_phone.look_until_yes"));
});

test("a moved phone draws only that, not the app", async () => {
  const app = await load({ summary: { isMoved: true, questions: [] } });
  mount(html`${app.place.unlessStopped(() => html`<main data-app>app</main>`)}`);
  await settled();
  expect(textOf("[data-phone-stopped] h1")).toBe(copy("new_phone.moved"));
  expect(document.querySelector("[data-app]")).toBeNull();
});

test("a refused phone draws only that, not the app", async () => {
  const cameBack = { computer: "Home Mac", state: "refused" as const };
  const app = await load({ summary: { cameBack, questions: [] } });
  mount(html`${app.place.unlessStopped(() => html`<main data-app>app</main>`)}`);
  await settled();
  expect(textOf("[data-phone-stopped] h1")).toBe(copy("new_phone.refused"));
  expect(document.querySelector("[data-app]")).toBeNull();
});

test("what opens above the pages shows until the phone was replaced", async () => {
  const app = await load();
  const above = app.place.hiddenWhenStopped(() => html`<div data-above>Join?</div>`);
  mount(html`<main ?inert=${app.place.hiddenWhenStopped(() => true)}></main>${above}`);
  await settled();
  expect(textOf("[data-above]")).toBe("Join?");
  expect(document.querySelector("main[inert]")).not.toBeNull();
  backend.summary = { isMoved: true, questions: [] };
  await app.started.readNewPhone();
  await settled();
  expect(document.querySelector("[data-above]")).toBeNull();
  // The page that says so has buttons.
  expect(document.querySelector("main[inert]")).toBeNull();
});

test("start over asks first, then starts over", async () => {
  const app = await load({ summary: { isMoved: true, questions: [] } });
  mount(html`${app.place.unlessStopped(() => html`<main>app</main>`)}`);
  await settled();
  tap(copy("new_phone.start_over"));
  await settled();
  expect(backend.calls).toEqual([]);
  backend.summary = { isMoved: true, questions: [], willStartOver: true };
  await answerConfirm(copy("own_computers.delete_everything"));
  await vi.waitFor(() => expect(backend.calls).toEqual([["startOver", true]]));
});

test("a phone set to start over shows how to finish, and keeps everything", async () => {
  const app = await load({ summary: { isMoved: true, questions: [], willStartOver: true } });
  mount(html`${app.place.unlessStopped(() => html`<main>app</main>`)}`);
  await settled();
  expect(textOf("[data-reopen]")).toBe(copy("new_phone.close_and_open"));
  expect(document.querySelector("[data-start-over]")).toBeNull();
  tap(copy("own_computers.keep_everything"));
  await vi.waitFor(() => expect(backend.calls).toEqual([["startOver", false]]));
});

test("a computer shows a QR code and a link to copy", async () => {
  const app = await load();
  mount(app.code.newPhoneCodePart());
  await settled();
  backend.replies.showCode = [
    null,
    { questions: [], code: { ...CODE, endsAt: Date.now() + 15 * 60_000 } },
  ];
  tap(copy("own_computers.show_code"));
  await settled();
  expect(document.querySelector("[data-computer-code] svg")?.getAttribute("aria-label")).toBe(
    copy("new_phone.qr_code"),
  );
  expect(hasButton(copy("invite.copy_link"))).toBe(true);
  expect(buildNewPhoneLink(CODE)).toContain("#b=");
});

test("a code that ran out offers a new one", async () => {
  const app = await load({ summary: { code: { ...CODE, endsAt: Date.now() + 1 } } });
  mount(app.code.newPhoneCodePart());
  await settled();
  expect(document.querySelector("[data-computer-code]")).not.toBeNull();
  backend.summary = { questions: [] };
  await app.started.readNewPhone();
  await settled();
  expect(textOf("[data-new-phone-code] [role=status]")).toBe(copy("own_computers.code_ran_out"));
  expect(hasButton(copy("own_computers.show_new_code"))).toBe(true);
});

test("a code that was not made says so", async () => {
  const app = await load();
  mount(app.code.newPhoneCodePart());
  await settled();
  backend.replies.showCode = [{ code: NewPhoneError.WRITE_FAILED, message: "" }, undefined];
  tap(copy("own_computers.show_code"));
  await settled();
  expect(textOf("[data-new-phone-code] [role=status]")).toBe(copy("own_computers.no_code"));
});

test("a named phone is said to wait for a yes", async () => {
  const app = await load({ summary: { named: { state: "waiting", isOnline: true } } });
  mount(app.code.newPhoneCodePart());
  await settled();
  expect(textOf("[data-named-phone]")).toBe(copy("new_phone.waits_for_yes"));
});

test("a phone that uses the code is said to wait, and the code of the next one runs out", async () => {
  const code = { ...CODE, endsAt: Date.now() + 15 * 60_000 };
  const named = { state: "waiting", isOnline: true, endsAt: Date.now() + DAY } as const;
  const app = await load({ summary: { code } });
  mount(app.code.newPhoneCodePart());
  await settled();
  backend.summary = { questions: [], named };
  await app.started.readNewPhone();
  await settled();
  expect(textOf("[data-named-phone]")).toBe(
    copy("new_phone.replaces_after", { end: endText(named.endsAt) }),
  );
  backend.replies.showCode = [null, { questions: [], code, named }];
  tap(copy("own_computers.show_new_code"));
  await settled();
  expect(document.querySelector("[data-computer-code]")).not.toBeNull();
  backend.summary = { questions: [], named: { ...named, isOnline: false } };
  await app.started.readNewPhone();
  await settled();
  expect(textOf("[data-new-phone-code] [role=status]")).toBe(copy("own_computers.code_ran_out"));
});

test("a phone the answer to Show code names already did not use that code", async () => {
  const code = { ...CODE, endsAt: Date.now() + 15 * 60_000 };
  const named = { state: "waiting", isOnline: true, endsAt: Date.now() + DAY } as const;
  const app = await load();
  mount(app.code.newPhoneCodePart());
  await settled();
  backend.replies.showCode = [null, { questions: [], code, named }];
  tap(copy("own_computers.show_code"));
  await settled();
  backend.summary = { questions: [], named };
  await app.started.readNewPhone();
  await settled();
  expect(textOf("[data-new-phone-code] [role=status]")).toBe(copy("own_computers.code_ran_out"));
});

test("a page without albums says they are coming back while the new phone waits", async () => {
  const app = await load({
    summary: { cameBack: { computer: "Home Mac", state: "waiting" }, questions: [] },
  });
  const view = app.place.comingBackOr({
    coming: () => html`<p data-page>coming</p>`,
    otherwise: () => html`<p data-page>nothing yet</p>`,
  });
  mount(html`${view}`);
  await settled();
  expect(textOf("[data-page]")).toBe("coming");
  backend.summary = { cameBack: { computer: "Home Mac", state: "followed" }, questions: [] };
  await app.started.readNewPhone();
  await settled();
  expect(textOf("[data-page]")).toBe("nothing yet");
});

test("the albums are read again once the wait is over, and not before", async () => {
  const cameBack = { computer: "Home Mac", state: "waiting" } as const;
  const app = await load({ summary: { cameBack, questions: [] } });
  await app.started.readNewPhone();
  await settled();
  expect(backend.calls).toEqual([]);
  backend.summary = { cameBack: { ...cameBack, state: "followed" }, questions: [] };
  await app.started.readNewPhone();
  await settled();
  expect(backend.calls.map(([name]) => name)).toEqual(["folders", "status"]);
});

test("a new phone that waits is not told that its no removes the computer", async () => {
  const app = await load({
    summary: { cameBack: { computer: "Home Mac", state: "waiting" }, questions: [ASKED] },
  });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  expect(document.querySelector("dialog")?.textContent).toContain(copy("new_phone.if_not_mine"));
});

test("a refused phone in Kid mode shows the way out of it, and no Start over", async () => {
  const app = await load({
    summary: { cameBack: { computer: "Home Mac", state: "refused" }, questions: [] },
  });
  const { kidModeActor } = await import("../../kid-mode/kid-mode");
  const { foundOn } = await import("../../machines/kid-mode-machine");
  kidModeActor.send(foundOn.create());
  mount(html`${app.place.unlessStopped(() => html`<main data-app>app</main>`)}`);
  await settled();
  expect(document.querySelector("[data-start-over]")).toBeNull();
  expect(document.querySelector("[data-phone-stopped] [data-kid-mode-card]")).not.toBeNull();
});

test("a phone with albums hears at once that it can't get a lost one's", async () => {
  const app = await load();
  const { foldersActor } = await import("../../machines/folders-machine");
  const context = { ...foldersActor.snapshot().context, folders: [{ id: "f1" }] };
  vi.spyOn(foldersActor, "snapshot").mockReturnValue({ context } as never);
  mount(app.sheet.newPhoneSheet());
  app.started.bringBack.follow(CODE);
  await settled();
  expect(textOf("dialog [role=alert]")).toBe(copy("new_phone.not_new"));
  expect(backend.calls.filter(([name]) => name === "bring")).toEqual([]);
});

test("albums that are refused after the sheet was closed say so", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  app.started.bringBack.follow(CODE);
  await settled();
  let refuse = () => {};
  backend.replies.bring = new Promise((resolve) => {
    refuse = () => resolve([{ code: NewPhoneError.NOT_NEW, message: "" }, null]);
  });
  tap(copy("new_phone.get_albums"));
  await vi.waitFor(() => tap(copy("own_computers.keep_looking")));
  expect(textOf("dialog h3")).toBe("");
  refuse();
  await vi.waitFor(() => expect(textOf("dialog [role=alert]")).toBe(copy("new_phone.not_new")));
});

test("each answer says in its own button what it does, and none of them is the loud one", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  expect(textOf("[data-is-mine]")).toBe(
    "Yes, it's mine This phone stops showing your albums. On the new one, you can only look in those you made.",
  );
  expect(textOf("[data-not-mine]")).toMatch(/^No, it isn't mine That phone gets nothing new/);
  expect(document.querySelector("dialog .ui-btn-primary")).toBeNull();
});

test("a new phone shows the ID of the computer in the link before it takes anything", async () => {
  const app = await load();
  mount(app.sheet.newPhoneSheet());
  app.started.bringBack.follow(CODE);
  await settled();
  const head = CODE.computer.slice(0, 2);
  expect(textOf("dialog [data-device-id]")).toBe(
    `${copy("own_computers.id_of_computer")} id of ${head} ${copy("own_computers.compare_id")}`,
  );
  expect(backend.calls).toEqual([]);
});

test("the old phone shows the ID of the new one, not only that it came", async () => {
  const app = await load({ summary: { questions: [ASKED] } });
  mount(app.place.newPhoneQuestionSheet());
  await settled();
  const head = ASKED.phone.slice(0, 2);
  expect(textOf("dialog [data-device-id]")).toBe(
    `${copy("new_phone.its_id")} id of ${head} ${copy("new_phone.compare_id")}`,
  );
});
