import type { ComputerCode, ComputersSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import {
  computerCode,
  computerCodeActor,
  startOver,
} from "../../machines/own-computer/own-computers";
import { buildComputerLink } from "../../utils/computer-link";
import { confirmAction } from "../confirm";
import { qrPicture } from "../invite-qr";
import { copyText } from "../share-text";
import { toast } from "../toast";

export type ComputerOwner = NonNullable<ComputersSummary["owner"]>;

async function copyLink(code: ComputerCode): Promise<void> {
  const isCopied = await copyText(buildComputerLink(code));
  toast(isCopied ? copy("own_computers.link_copied") : copy("own_computers.couldn_t_copy"));
}

function codeBody(code: ComputerCode | undefined): TemplateResult {
  const address = code === undefined ? undefined : buildComputerLink(code);
  const buttons =
    code === undefined
      ? nothing
      : html`<button class="ui-btn-primary w-full" type="button" @click=${() => copyLink(code)}>
            ${t("invite.copy_link")}
          </button>
          <button class="ui-btn-ghost w-full" type="button" @click=${computerCode.hide}>
            ${t("own_computers.hide_code")}
          </button>`;
  return html`<div class="mt-4" data-computer-code>
      ${qrPicture(address, { label: copy("own_computers.qr_code") })}
      <p class="mt-2 text-center text-sm text-muted">${t("own_computers.scan_this")}</p>
    </div>
    <div class="mt-4 flex flex-col gap-2">${buttons}</div>`;
}

interface AskOptions {
  label: TemplateResult;
  line: TemplateResult;
}

function askBody(options: AskOptions): TemplateResult {
  return html`<p class="mt-1 text-sm text-muted" role="status">${options.line}</p>
    <button class="ui-btn-primary mt-3" type="button" data-show-code @click=${computerCode.show}>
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
  return html`${watch(computerCodeActor, ({ path, payload }) => {
    const [state] = path;
    if (state === "makingCode") return codePart(codeBody(undefined));
    if (state === "showingCode") {
      return codePart(codeBody((payload as { code: ComputerCode }).code));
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
      return codePart(askBody({ line, label: t("own_computers.show_new_code") }));
    }
    const isFailed = state === "codeNotMade";
    const line = isFailed ? t("own_computers.no_code") : t("own_computers.how_to_show");
    return codePart(askBody({ line, label: t("own_computers.show_code") }));
  })}`;
}
