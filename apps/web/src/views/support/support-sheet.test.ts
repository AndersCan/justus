// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, expect, test } from "vite-plus/test";
import type { PeersReport } from "@justus/core";
import { copy } from "../../copy/copy";
import { gateway } from "../../gateway";
import { support, supportActor } from "../../machines/support/support";
import type { SupportContext } from "../../machines/support/support-machine";
import { supportMail, supportReport } from "./support-report";
import {
  supportBody,
  type SupportBodyOptions,
  supportButton,
  supportSheetView,
} from "./support-sheet";

const USER_AGENT = "Mozilla/5.0 (Linux; Android 15; Pixel 8 Build/AP3A.1; wv) AppleWebKit/537.36";
const AT = Date.UTC(2027, 0, 1, 10, 42);
const CONTEXT: SupportContext = { at: AT };
const EMPTY_REPORT: PeersReport = { now: 0, isOnline: true, known: [], answered: [], peers: [] };
const realReport = gateway.peers.report;

interface FindOptions {
  root: ParentNode;
  selector: string;
}

/** A clipboard fake that keeps what it was given; `fails` makes it reject. */
interface ClipboardFake {
  written: string[];
  writeClipboard: (text: string) => Promise<void>;
}

function clipboardFake(fails: boolean): ClipboardFake {
  const written: string[] = [];
  function writeClipboard(text: string): Promise<void> {
    written.push(text);
    return fails ? Promise.reject(new Error("denied")) : Promise.resolve();
  }
  return { written, writeClipboard };
}

function bodyOptions(clipboard: ClipboardFake): SupportBodyOptions {
  return {
    writeClipboard: clipboard.writeClipboard,
    isOnMobileData: false,
    version: "1.2.3",
    userAgent: USER_AGENT,
  };
}

/** The report the body shows for `CONTEXT` and these options. */
function reportOf(options: SupportBodyOptions): string {
  return supportReport({
    peers: CONTEXT.peers,
    aboutId: CONTEXT.aboutId,
    isOnMobileData: options.isOnMobileData,
    at: AT,
    version: options.version,
    userAgent: options.userAgent,
  });
}

function renderInto(template: ReturnType<typeof supportBody>): HTMLDivElement {
  const host = document.createElement("div");
  render(template, host);
  return host;
}

function findIn(options: FindOptions): HTMLElement {
  const found = options.root.querySelector<HTMLElement>(options.selector) ?? undefined;
  if (found === undefined) throw new Error(`no element for ${options.selector}`);
  return found;
}

/** Lets the promises of the actor and the clipboard settle. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** The text of the newest toast on the page. */
function toastText(): string {
  const toasts = document.querySelectorAll(".ui-toast");
  return toasts[toasts.length - 1]?.textContent?.trim() ?? "";
}

/** A peers answer for the actor; never settles when `pending`. */
function answerWith(pending: boolean): typeof gateway.peers.report {
  if (pending) return () => new Promise(() => {});
  return () => Promise.resolve([null, EMPTY_REPORT]);
}

async function readySheet(): Promise<HTMLDivElement> {
  gateway.peers.report = answerWith(false);
  support.open();
  await settle();
  expect(supportActor.snapshot().path[0]).toBe("showingReport");
  return renderInto(supportSheetView());
}

afterEach(() => {
  support.close();
  gateway.peers.report = realReport;
});

test("the button is a grey button of type button that opens the sheet", () => {
  let opened = 0;
  const host = renderInto(
    supportButton({
      open: () => {
        opened += 1;
      },
    }),
  );
  const button = findIn({ root: host, selector: "[data-support]" });
  expect(button.tagName).toBe("BUTTON");
  expect(button.getAttribute("type")).toBe("button");
  expect(button.classList.contains("ui-btn-ghost")).toBe(true);
  expect(button.textContent?.trim()).toBe(copy("support.contact"));
  button.click();
  expect(opened).toBe(1);
});

test("the report is in a selectable pre, exactly the text supportReport writes", () => {
  const options = bodyOptions(clipboardFake(false));
  const host = renderInto(supportBody(CONTEXT, options));
  const pre = findIn({ root: host, selector: "pre[data-support-report]" });
  expect(pre.textContent).toBe(reportOf(options));
  expect(pre.classList.contains("select-text")).toBe(true);
});

test("the mail link is the main button, with the report in a mailto and no target", () => {
  const options = bodyOptions(clipboardFake(false));
  const host = renderInto(supportBody(CONTEXT, options));
  const link = findIn({ root: host, selector: "a[data-support-mail]" });
  expect(link.classList.contains("ui-btn-primary")).toBe(true);
  expect(link.textContent?.trim()).toBe(copy("support.send"));
  expect(link.getAttribute("href")).toBe(
    supportMail(reportOf(options), { subject: copy("support.mail_subject") }),
  );
  expect(link.hasAttribute("target")).toBe(false);
});

test("Copy writes exactly the report, then a toast says it is copied", async () => {
  const clipboard = clipboardFake(false);
  const options = bodyOptions(clipboard);
  const host = renderInto(supportBody(CONTEXT, options));
  const copyButton = findIn({ root: host, selector: "button[data-support-copy]" });
  expect(copyButton.classList.contains("ui-btn-ghost")).toBe(true);
  expect(copyButton.textContent?.trim()).toBe(copy("error_details.copy_details"));
  copyButton.click();
  await settle();
  expect(clipboard.written).toEqual([reportOf(options)]);
  expect(toastText().trim()).toBe(copy("error_details.copied"));
});

test("a clipboard that fails shows the toast that says it could not copy", async () => {
  const host = renderInto(supportBody(CONTEXT, bodyOptions(clipboardFake(true))));
  findIn({ root: host, selector: "button[data-support-copy]" }).click();
  await settle();
  expect(toastText().trim()).toBe(copy("logs.couldn_t_copy_select_and"));
});

test("the body draws the report, then the mail link, then Copy, in one block", () => {
  const host = renderInto(supportBody(CONTEXT, bodyOptions(clipboardFake(false))));
  const found = host.querySelectorAll(
    "[data-support-report],[data-support-mail],[data-support-copy]",
  );
  expect([...found].map((element) => element.tagName)).toEqual(["PRE", "A", "BUTTON"]);
  const link = findIn({ root: host, selector: "a[data-support-mail]" });
  const copyButton = findIn({ root: host, selector: "button[data-support-copy]" });
  expect(link.parentElement).toBe(copyButton.parentElement);
  expect(link.parentElement?.classList.contains("space-y-2")).toBe(true);
});

test("closed: the sheet renders nothing", () => {
  const host = renderInto(supportSheetView());
  expect(host.querySelector("dialog")).toBeNull();
  expect(host.textContent?.trim()).toBe("");
});

test("reading: the sheet shows its title and Close, but no report, mail link or Copy", () => {
  gateway.peers.report = answerWith(true);
  support.open();
  expect(supportActor.snapshot().path[0]).toBe("reading");
  const host = renderInto(supportSheetView());
  expect(findIn({ root: host, selector: "dialog h3" }).textContent?.trim()).toBe(
    copy("support.contact"),
  );
  expect(host.querySelector("[data-dismiss]")).not.toBeNull();
  expect(host.querySelector("pre[data-support-report]")).toBeNull();
  expect(host.querySelector("a[data-support-mail]")).toBeNull();
  expect(host.querySelector("button[data-support-copy]")).toBeNull();
});

test("ready: the sheet shows its title, the body and Close", async () => {
  const host = await readySheet();
  expect(findIn({ root: host, selector: "dialog h3" }).textContent?.trim()).toBe(
    copy("support.contact"),
  );
  expect(host.querySelector("pre[data-support-report]")).not.toBeNull();
  expect(host.querySelector("a[data-support-mail]")).not.toBeNull();
  expect(host.querySelector("button[data-support-copy]")).not.toBeNull();
  expect(host.querySelector("[data-dismiss]")).not.toBeNull();
});

test("Close calls support.close, which closes the actor", async () => {
  const host = await readySheet();
  findIn({ root: host, selector: "[data-dismiss]" }).click();
  expect(supportActor.snapshot().path[0]).toBe("closed");
});
