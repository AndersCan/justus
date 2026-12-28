import { buildComputerLink, type ComputerCode, type ComputersSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import {
  computerCode,
  computerCodeActor,
  startOver,
} from "../../machines/own-computer/own-computers";
import { confirmAction } from "../confirm";
import { qrPicture } from "../invite-qr";
import { copyText } from "../share-text";
import { toast } from "../toast";

export type ComputerOwner = NonNullable<ComputersSummary["owner"]>;

async function copyLink(link: string): Promise<void> {
  const isCopied = await copyText(link);
  toast(isCopied ? copy("own_computers.link_copied") : copy("own_computers.couldn_t_copy"));
}

interface CodeBodyOptions {
  /** What a screen reader says of the QR code. */
  label: string;
  how: TemplateResult;
  hide: () => void;
}

/** A link as a QR code and to copy; without one while it is being made. */
export function codeBody(link: string | undefined, options: CodeBodyOptions): TemplateResult {
  const { label, how, hide } = options;
  const buttons =
    link === undefined
      ? nothing
      : html`<button class="ui-btn-primary w-full" type="button" @click=${() => copyLink(link)}>
            ${t("invite.copy_link")}
          </button>
          <button class="ui-btn-ghost w-full" type="button" @click=${hide}>
            ${t("own_computers.hide_code")}
          </button>`;
  return html`<div class="mt-4" data-computer-code>
      ${qrPicture(link, { label })}
      <p class="mt-2 text-center text-sm text-muted">${how}</p>
    </div>
    <div class="mt-4 flex flex-col gap-2">${buttons}</div>`;
}

function shownCode(code: ComputerCode | undefined): TemplateResult {
  return codeBody(code === undefined ? undefined : buildComputerLink(code), {
    label: copy("own_computers.qr_code"),
    how: t("own_computers.scan_this"),
    hide: computerCode.hide,
  });
}

interface AskOptions {
  label: TemplateResult;
  line: TemplateResult;
  show: () => void;
  /** Nothing has to be done: the button is only a way. */
  isQuiet?: boolean;
}

/** What a code is for, or why none shows, with the button that makes one. */
export function askBody(options: AskOptions): TemplateResult {
  const look = options.isQuiet ? "ui-btn-ghost" : "ui-btn-primary";
  return html`<p class="mt-1 text-sm text-muted" role="status">${options.line}</p>
    <button
      class="${look} mt-3"
      type="button"
      data-show-code
      @click=${options.show}
    >
      ${options.label}
    </button>`;
}

/** Whose computer this is, or that they removed it. */
export function ownerLine(owner: ComputerOwner): TemplateResult {
  const { name, isShutOut } = owner;
  if (isShutOut) {
    return name === ""
      ? t("own_computers.removed_by_phone")
      : t("own_computers.removed_by", { name });
  }
  return name === "" ? t("own_computers.of_a_phone") : t("own_computers.of_person", { name });
}

/** Asks first: what no phone has any more is gone for good. */
async function askToStartOver(): Promise<void> {
  const isSure = await confirmAction({
    title: copy("own_computers.start_over_question"),
    detail: copy("own_computers.start_over_detail"),
    confirmLabel: copy("own_computers.delete_everything"),
    tone: "danger",
  });
  if (isSure) await startOver({ isWanted: true });
}

function ownedPart(owner: ComputerOwner): TemplateResult {
  return html`<p class="text-sm text-fg" role="status" data-computer-owner>${ownerLine(owner)}</p>`;
}

/** On somebody's computer, below all else on the page. */
export function startOverPart(): TemplateResult {
  return html`${watch(computerCodeActor, ({ path: [state] }) => {
    if (state !== "belongsToPerson" && state !== "shutOutByPerson") return nothing;
    return html`<section class="border-t border-line pt-4">
      <button
        class="ui-btn-ghost text-danger-fg"
        type="button"
        data-start-over
        @click=${askToStartOver}
      >
        ${t("own_computers.start_over")}
      </button>
    </section>`;
  })}`;
}

/** Nothing is deleted before Justus opens again, so there is a way back. */
function reopenPart(): TemplateResult {
  const keep = () => startOver({ isWanted: false });
  return html`<p class="text-sm text-fg" role="status" data-reopen>
      ${t("own_computers.quit_and_open")}
    </p>
    <button class="ui-btn-ghost" type="button" @click=${keep}>
      ${t("own_computers.keep_everything")}
    </button>`;
}

function codePart(body: TemplateResult): TemplateResult {
  return html`<section class="border-t border-line pt-4">
    <h2 class="text-base font-semibold text-fg">${t("own_computers.save_here")}</h2>
    ${body}
  </section>`;
}

/** On a computer: the code for a phone, or whose computer this is. */
export function computerCodePart(): TemplateResult {
  const { show } = computerCode;
  return html`${watch(computerCodeActor, ({ path, payload }) => {
    const [state] = path;
    if (state === "makingCode") return codePart(shownCode(undefined));
    if (state === "showingCode") {
      return codePart(shownCode((payload as { code: ComputerCode }).code));
    }
    if (state === "belongsToPerson" || state === "shutOutByPerson") {
      const { owner } = payload as { owner: ComputerOwner };
      return ownedPart(owner);
    }
    if (state === "waitingToReopen") {
      return reopenPart();
    }
    if (state === "codeRanOut") {
      const line = t("own_computers.code_ran_out");
      return codePart(askBody({ show, line, label: t("own_computers.show_new_code") }));
    }
    const isFailed = state === "codeNotMade";
    const line = isFailed ? t("own_computers.no_code") : t("own_computers.how_to_show");
    return codePart(askBody({ show, line, label: t("own_computers.show_code") }));
  })}`;
}
