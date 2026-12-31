import type { ComputerCode } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import type { RefusedWhy } from "../../machines/own-computer/bring-code-machine";
import type { CodeSheet } from "../../machines/own-computer/code-sheet";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { toast } from "../toast";
import { deviceIdsActor } from "../../machines/device-ids/device-ids";
import { idIn } from "../../machines/device-ids/device-ids-machine";
import { idLines, idWait } from "./device-id";

/** What the computer calls itself, which can be empty in a link. */
export function computerNameIn(code: Pick<ComputerCode, "name">): string {
  return code.name === "" ? copy("own_computers.the_computer") : code.name;
}

/** What one of the two sheets says and does. `name`: what the computer calls itself. */
interface CodeSheetOptions {
  codes: CodeSheet;
  title: () => string;
  how: () => TemplateResult;
  notALink: () => TemplateResult;
  isLink: (text: string) => boolean;
  question: (name: string) => string;
  /** What the person agrees to. */
  effect: () => TemplateResult;
  agree: (name: string) => TemplateResult;
  worked: (name: string) => string;
  /** What to do once it worked, and how far it is. */
  next: (code: ComputerCode) => TemplateResult;
  couldNot: (name: string) => string;
  /** What shows while the computer is found and did not answer yet. Without it the sheet says that it looks. */
  found?: (name: string) => TemplateResult;
  /** What it says when the code was used before. */
  used: () => TemplateResult;
}

interface LinkBodyOptions extends CodeSheetOptions {
  isWrong: boolean;
}

/** How to scan the code a computer shows, and a box for the link under it. */
function linkBody(options: LinkBodyOptions): TemplateResult {
  const { how, notALink, isWrong, isLink, codes } = options;
  const { paste, close } = codes;

  async function pasteLink(): Promise<void> {
    const text = await navigator.clipboard.readText().catch(() => undefined);
    if (text === undefined) toast(copy("albums.couldn_t_read_the_clipboard"));
    else paste(text);
  }

  /** A whole link in the box needs no other tap. */
  function linkTyped(event: Event): void {
    const input = event.currentTarget;
    if (input instanceof HTMLInputElement && isLink(input.value)) paste(input.value);
  }

  /** What was typed or pasted into the box itself, once the person is done with it. */
  function linkEntered(event: Event): void {
    const input = event.currentTarget;
    if (!(input instanceof HTMLInputElement) || input.value.trim() === "") return;
    paste(input.value);
  }

  const line = isWrong
    ? html`<p class="mt-1 text-xs text-danger-fg" role="alert">${notALink()}</p>`
    : nothing;
  return html`<p class="mt-3 text-sm text-fg">${how()}</p>
    <label class="mt-4 block text-sm font-medium text-fg" for="computer-link">
      ${t("own_computers.or_paste")}
    </label>
    <div class="mt-1 flex gap-2">
      <input
        id="computer-link"
        class="ui-input min-w-0 flex-1"
        spellcheck="false"
        autocapitalize="none"
        autocomplete="off"
        autocorrect="off"
        @input=${linkTyped}
        @change=${linkEntered}
      />
      <button class="ui-btn-ghost" type="button" data-paste-computer @click=${pasteLink}>
        ${t("albums.paste")}
      </button>
    </div>
    ${line} ${closeButton({ close })}`;
}

interface ButtonsOptions {
  /** Closes the sheet. */
  quiet: TemplateResult;
  main: TemplateResult;
  isWaiting?: boolean;
}

/** Closes the sheet, or agrees to what the code does. */
function agreeButtons(codes: CodeSheet, options: ButtonsOptions): TemplateResult {
  const { quiet, main, isWaiting = false } = options;
  return html`<div class="mt-4 flex justify-end gap-2">
    <button class="ui-btn-ghost" type="button" data-dismiss @click=${codes.close}>${quiet}</button>
    <button
      class="ui-btn-primary"
      type="button"
      ?disabled=${isWaiting}
      @click=${codes.agree}
    >
      ${main}
    </button>
  </div>`;
}

interface ConfirmBodyOptions extends CodeSheetOptions {
  asked: ComputerCode;
  isUnlocking: boolean;
}

/**
 * What the person agrees to, and the ID of the computer in the link to compare: the backend talks only to a computer
 * that proves to be that one. The name in a link can be anything. Nobody agrees before the ID shows.
 */
function confirmBody(options: ConfirmBodyOptions): TemplateResult {
  const { codes, asked, isUnlocking, agree, effect } = options;
  const label = t("own_computers.id_of_computer");

  function draw(snapshot: ReturnType<typeof deviceIdsActor.snapshot>): TemplateResult {
    const id = idIn(snapshot.context, { identity: asked.computer });
    const shown =
      id === undefined
        ? idWait({ label })
        : idLines(id, { label, how: t("own_computers.compare_id") });
    const buttons = agreeButtons(codes, {
      quiet: t("invite.cancel"),
      main: agree(computerNameIn(asked)),
      isWaiting: isUnlocking || id === undefined,
    });
    return html`${shown} ${buttons}`;
  }

  return html`<p class="mt-3 text-sm text-fg">${effect()}</p>
    ${watch(deviceIdsActor, draw)}`;
}

/** The phone looks for the computer, and goes on once the sheet is closed. */
function lookingBody(line: TemplateResult, codes: CodeSheet): TemplateResult {
  return html`<p class="mt-3 text-sm text-fg">${line}</p>
    <div class="mt-4 flex justify-end gap-2">
      <button class="ui-btn-ghost" type="button" @click=${codes.stop}>
        ${t("own_computers.stop")}
      </button>
      <button class="ui-btn-primary" type="button" data-dismiss @click=${codes.close}>
        ${t("own_computers.keep_looking")}
      </button>
    </div>`;
}

/** The computer was found, and its answer is on its way. The row on the page has the way to stop. */
function foundBody(steps: TemplateResult, codes: CodeSheet): TemplateResult {
  return html`${steps}
    <p class="mt-3 text-sm text-muted">${t("own_computers.keep_both_open")}</p>
    ${closeButton({ close: codes.close })}`;
}

function whyNot(why: RefusedWhy, options: CodeSheetOptions): TemplateResult {
  switch (why) {
    case "tooOld":
      return t("own_computers.code_too_old");
    case "used":
      return options.used();
    case "full":
      return t("own_computers.too_many");
    case "shutOut":
      return t("own_computers.was_removed");
    case "owned":
      return t("own_computers.is_owned");
    case "notNew":
      return t("new_phone.not_new");
    case "failed":
      return t("own_computers.failed");
  }
}

function refusedBody(why: RefusedWhy, options: CodeSheetOptions): TemplateResult {
  const { codes } = options;
  const buttons =
    why === "failed"
      ? agreeButtons(codes, { quiet: t("invite.close"), main: t("friend_link.try_again") })
      : closeButton({ close: codes.close });
  return html`<p class="mt-3 text-sm text-fg" role="alert">${whyNot(why, options)}</p>
    ${buttons}`;
}

/** Draws the sheet that brings a computer its code back. It also opens by itself when the computer answered. */
export function drawCodeSheet(options: CodeSheetOptions): () => TemplateResult {
  const { codes } = options;
  const modal = modalDialog();

  function draw(snapshot: ReturnType<typeof codes.actor.snapshot>) {
    const { path, payload, context } = snapshot;
    const [state] = path;
    if (state === "enteringCode" || state === "linkIsWrong") {
      const body = linkBody({ ...options, isWrong: state === "linkIsWrong" });
      return sheet(options.title(), { modal, body, startsOnTitle: true });
    }
    if (state === "noCodeSheet" || context.asked === undefined) return nothing;
    const { asked, attempt } = context;
    const name = computerNameIn(asked);
    const isFound = attempt?.isFound === true && attempt.secret === asked.secret;
    const found = isFound ? options.found : undefined;
    switch (state) {
      case "confirmingComputer":
      case "unlockingPhone": {
        const isUnlocking = state === "unlockingPhone";
        const body = confirmBody({ ...options, asked, isUnlocking });
        return sheet(options.question(name), { modal, body });
      }
      case "reachingComputer":
      case "computerNotReached": {
        const isLate = state === "computerNotReached";
        if (found) {
          const body = foundBody(found(name), codes);
          return sheet(options.title(), { modal, body });
        }
        if (isLate) {
          const body = lookingBody(t("own_computers.check_the_computer"), codes);
          return sheet(copy("own_computers.not_found_yet", { name }), { modal, body });
        }
        const body = lookingBody(t("own_computers.keep_both_open"), codes);
        return sheet(copy("own_computers.looking_for", { name }), { modal, body });
      }
      case "codeWorked": {
        const body = html`${options.next(asked)}
          ${closeButton({ close: codes.close })}`;
        return sheet(options.worked(name), { modal, body });
      }
      case "codeRefused": {
        const { why } = payload as { why: RefusedWhy };
        return sheet(options.couldNot(name), { modal, body: refusedBody(why, options) });
      }
      default:
        return nothing;
    }
  }

  return () => html`${watch(codes.actor, draw)}`;
}
