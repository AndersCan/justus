import { pathFor } from "../../machines/router-machine";
import { buildComputerLink, type ComputerCode, type ComputersSummary } from "@justus/core";
import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { computerCode, startOver } from "../../machines/own-computer/own-computers";
import type { ShownCode } from "../../machines/own-computer/shown-code";
import { confirmAction } from "../confirm";
import { qrPicture } from "../invite-qr";
import { copyText } from "../share-text";
import { spinner } from "../download-card";
import { thisMachine } from "../this-device";
import { toast } from "../toast";
import { stepsOnComputer } from "../computer-saving/add-steps";
import { deviceId, type IdLinesOptions, ownDeviceId } from "./device-id";

export type ComputerOwner = NonNullable<ComputersSummary["owner"]>;

async function copyLink(link: string): Promise<void> {
  const isCopied = await copyText(link);
  toast(isCopied ? copy("own_computers.link_copied") : copy("own_computers.couldn_t_copy"));
}

interface CodeBodyOptions {
  /** Whether `how` also says that this computer waits, so something moves beside it. */
  isWaiting?: boolean;
  /** What a screen reader says of the QR code. */
  label: string;
  how: TemplateResult;
  hide: () => void;
}

/** This computer's ID, which the phone shows too. */
function thisComputersId(options: Pick<IdLinesOptions, "isSecond"> = {}): TemplateResult {
  return ownDeviceId({ ...options, label: t("own_computers.this_id", { here: thisMachine() }) });
}

/** A link as a QR code and to copy; without one while it is being made. */
function codeBody(link: string | undefined, options: CodeBodyOptions): TemplateResult {
  const { label, how, hide, isWaiting } = options;
  const mark = isWaiting
    ? html`<span class="flex shrink-0" aria-hidden="true">${spinner()}</span>`
    : nothing;
  const buttons =
    link === undefined
      ? nothing
      : html`<button class="ui-btn-ghost w-full" type="button" @click=${() => copyLink(link)}>
            ${t("invite.copy_link")}
          </button>
          <button class="ui-btn-ghost w-full" type="button" @click=${hide}>
            ${t("own_computers.hide_code")}
          </button>`;
  return html`<div class="mt-4" data-computer-code>
      ${qrPicture(link, { label })}
      <p class="mt-2 flex items-center justify-center gap-2 text-center text-sm text-muted">
        ${mark}<span>${how}</span>
      </p>
    </div>
    ${thisComputersId()}
    <div class="mt-4 flex flex-col gap-2">${buttons}</div>`;
}

interface AskOptions {
  label: TemplateResult;
  line: TemplateResult;
  show: () => void;
  /** Nothing has to be done: the button is only a way. */
  isQuiet?: boolean;
}

/** What a code is for, or why none shows, with the button that makes one. */
function askBody(options: AskOptions): TemplateResult {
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

interface ShownCodeBodyOptions {
  codes: ShownCode;
  /** The link that holds the code. */
  link: (code: ComputerCode) => string;
  /** What a screen reader says of the QR code. */
  label: string;
  how: TemplateResult;
  /** Whether `how` also says that this computer waits, so something moves beside it. */
  isWaiting?: boolean;
  /** What shows once a phone came with the code. Without it the code goes on showing. */
  found?: TemplateResult;
  /** What shows before somebody asks for a code. */
  start: Omit<AskOptions, "show">;
}

/** The code, or the way to one. */
export function shownCodeBody(options: ShownCodeBodyOptions): TemplateResult {
  const { codes, link, label, how, isWaiting, found, start } = options;
  const { show, hide } = codes;

  function draw(snapshot: ReturnType<typeof codes.actor.snapshot>): TemplateResult {
    const { path, payload } = snapshot;
    const [state] = path;
    switch (state) {
      case "makingCode":
        return codeBody(undefined, { label, how, hide, isWaiting });
      case "phoneFound":
      case "showingCode": {
        if (state === "phoneFound" && found !== undefined) return found;
        const { code } = payload as { code: ComputerCode };
        return codeBody(link(code), { label, how, hide, isWaiting });
      }
      case "codeRanOut": {
        const line = t("own_computers.code_ran_out");
        return askBody({ show, line, label: t("own_computers.show_new_code") });
      }
      case "codeNotMade": {
        const line = t("own_computers.no_code");
        return askBody({ show, line, label: t("own_computers.show_code") });
      }
      default:
        return askBody({ show, ...start });
    }
  }

  return html`${watch(codes.actor, draw)}`;
}

/** Whose computer this is, or that they removed it. */
export function ownerLine(owner: ComputerOwner): TemplateResult {
  const { name, isShutOut } = owner;
  if (isShutOut) {
    return name === ""
      ? t("own_computers.removed_by_phone", { here: thisMachine() })
      : t("own_computers.removed_by", { name, here: thisMachine() });
  }
  return name === "" ? t("own_computers.of_a_phone") : t("own_computers.of_person", { name });
}

/** Asks first: what no phone has any more is gone for good. */
async function askToStartOver(): Promise<void> {
  const isSure = await confirmAction({
    title: copy("own_computers.start_over_question", { here: thisMachine() }),
    detail: copy("own_computers.start_over_detail", { here: thisMachine() }),
    confirmLabel: copy("own_computers.delete_everything"),
    tone: "danger",
  });
  if (isSure) await startOver({ isWanted: true });
}

/** On somebody's computer, below all else on the page. */
export function startOverPart(): TemplateResult {
  return html`<section class="pt-10">
    <button
      class="ui-btn-ghost text-danger-fg"
      type="button"
      data-start-over
      @click=${askToStartOver}
    >
      ${t("own_computers.start_over", { here: thisMachine() })}
    </button>
  </section>`;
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

/** The ID of the phone this computer belongs to: anybody can use the name it says. */
function ownerId(owner: ComputerOwner): TemplateResult {
  const { identity, name } = owner;
  const label = name === "" ? t("album.check_code") : t("friend_sheet.words_of", { name });
  return deviceId({ identity, label });
}

/** On somebody's computer: whose it is, or how to finish starting it over. */
export function ownerPart(owner: ComputerOwner): TemplateResult {
  if (owner.willStartOver) return reopenPart();
  return html`<p class="text-sm text-fg" role="status" data-computer-owner>${ownerLine(owner)}</p>`;
}

/** Both IDs, to compare with the phone. Below what the page is for. */
export function ownerIds(owner: ComputerOwner): TemplateResult {
  return html`<section class="border-t border-line pt-4">
    ${ownerId(owner)} ${thisComputersId({ isSecond: true })}
  </section>`;
}

/** The code a phone adds this device with, or `start` before there is one. */
function shownComputerCode(start: ShownCodeBodyOptions["start"]): TemplateResult {
  return shownCodeBody({
    codes: computerCode,
    link: buildComputerLink,
    label: copy("own_computers.qr_code"),
    how: t("own_computers.waiting_for_phone"),
    isWaiting: true,
    found: stepsOnComputer("adding"),
    start,
  });
}

/** On a computer that is nobody's: the code for a phone. */
export function computerCodePart(): TemplateResult {
  const body = shownComputerCode({
    line: t("own_computers.how_to_show"),
    label: t("own_computers.show_code"),
  });
  return html`<section class="border-t border-line pt-4">
    <h2 class="text-base font-semibold text-fg">${t("own_computers.save_here")}</h2>
    ${body}
  </section>`;
}

/** On a phone with nothing on it: the way to make it a backup of another phone. Its code then takes the page. */
export function phoneAsBackupPart(): TemplateResult {
  return html`<section class="border-t border-line pt-4" data-phone-as-backup>
    <h2 class="text-base font-semibold text-fg">${t("own_computers.use_as_backup")}</h2>
    ${shownComputerCode({ line: t("own_computers.saves_while_open"), label: t("own_computers.show_code") })}
  </section>`;
}

/** In the welcome: to the page that shows the code. */
export function useAsBackupLink(): TemplateResult {
  return html`<div class="text-center">
    <a class="ui-btn-ghost" href=${pathFor("computers")} data-use-as-backup>
      ${t("own_computers.use_as_backup")}
    </a>
  </div>`;
}
