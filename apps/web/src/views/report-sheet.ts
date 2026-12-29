import { html, nothing, render } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { onOutput } from "@mantaq/sugar";
import { report, reportActor } from "../machines/report-machine";
import { blocks } from "../machines/blocks-machine";
import { foldersActor } from "../machines/folders-machine";
import { toast } from "./toast";
import { modalDialog } from "./modal-dialog";
import { copy } from "../copy/copy";
import { isOnlyLookedAt } from "../utils/only-looked-at";

const REASONS = ["sexual", "violence", "harassment", "spam", "other"] as const;
type Reason = (typeof REASONS)[number];

const NOTE_MAX = 500;
const SUPPORT_EMAIL = "cankodeas@gmail.com";

export interface ReportSheetInput {
  folderId: string;
  about: { driveKey: string; photoId?: string };
  name: string;
  identity: string;
}

interface SheetState {
  reason?: Reason;
  note: string;
  alsoBlock: boolean;
}

const reportModal = modalDialog();

function reasonText(reason: Reason): string {
  switch (reason) {
    case "sexual":
      return copy("report_sheet.reason_sexual");
    case "violence":
      return copy("report_sheet.reason_violence");
    case "harassment":
      return copy("report_sheet.reason_harassment");
    case "spam":
      return copy("report_sheet.reason_spam");
    case "other":
      return copy("report_sheet.reason_other");
  }
}

/** The support mail names the reason only: no album, photo or device keys leave the phone. */
function supportHref(reason: Reason | undefined): string {
  const subject = `subject=${encodeURIComponent(copy("report_sheet.mail_subject"))}`;
  const body = reason ? `&body=${encodeURIComponent(reasonText(reason))}` : "";
  return `mailto:${SUPPORT_EMAIL}?${subject}${body}`;
}

function noteField(state: SheetState) {
  return html`<label class="mt-3 block text-sm font-medium text-fg" for="report-note"
      >${copy("report_sheet.note_label")}</label
    >
    <textarea
      id="report-note"
      data-report-note
      class="ui-input mt-1 w-full"
      maxlength=${NOTE_MAX}
      .value=${state.note}
      @input=${(e: Event) => {
        state.note = (e.target as HTMLTextAreaElement).value;
      }}
    ></textarea>`;
}

/** The "Also block" choice waits for the report outcome: it runs only once the report is sent. */
let pendingBlock: { identity: string; name: string } | null = null;

onOutput(reportActor, (e) => {
  if (e.type === "REPORTED") {
    toast(copy("report_sheet.reported"));
    if (pendingBlock) blocks.block(pendingBlock.identity, pendingBlock.name);
  }
  if (e.type === "REPORT_FAILED") toast(copy("report_sheet.report_failed"));
  if (e.type === "REPORTED" || e.type === "REPORT_FAILED") pendingBlock = null;
});

/** Open the report sheet for one photo or one person. Each call makes a fresh sheet. */
export function openReportSheet(input: ReportSheetInput): void {
  const { folderId, about, name, identity } = input;
  const { folders } = foldersActor.snapshot().context;
  // Nobody would get the report: only Justus support is left.
  const hasNoAdmin = folders.some(
    (album) => album.id === folderId && (album.ledByLostPhone || isOnlyLookedAt(album)),
  );
  const host = document.createElement("div");
  document.body.append(host);
  const state: SheetState = { note: "", alsoBlock: true };

  function close() {
    host.querySelector("dialog")?.close();
    host.remove();
  }

  function whomToBlock() {
    return state.alsoBlock && identity !== "" ? { identity, name } : null;
  }

  /** The tap opens the mail. */
  function mailInstead() {
    const person = whomToBlock();
    if (person) blocks.block(person.identity, person.name);
    close();
  }

  function submit() {
    if (!state.reason) return;
    const note = state.note.trim().slice(0, NOTE_MAX);
    report.send({
      folderId,
      about,
      reason: state.reason,
      ...(note === "" ? {} : { note }),
    });
    pendingBlock = whomToBlock();
    close();
  }

  function paint() {
    const title = copy("report_sheet.title", { name });
    const mail = html`<a
      class=${hasNoAdmin ? "ui-btn-primary inline-flex items-center" : "ui-link"}
      data-report-support
      href=${supportHref(state.reason)}
      @click=${hasNoAdmin ? mailInstead : nothing}
      >${copy("report_sheet.support_link")}</a
    >`;
    const note = hasNoAdmin ? nothing : noteField(state);
    const mailLine = hasNoAdmin ? nothing : html`<p class="mt-3 text-sm">${mail}</p>`;
    const send = hasNoAdmin
      ? mail
      : html`<button
        class="ui-btn-primary"
        type="button"
        data-report-done
        ?disabled=${!state.reason}
        @click=${submit}
      >
        ${copy("report_sheet.done")}
      </button>`;
    render(
      html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(reportModal)}>
        <div class="justus-sheet ui-sheet">
          <h3 class="break-words text-base font-semibold text-fg">${title}</h3>
          <fieldset class="mt-3">
            <legend class="text-sm font-medium text-fg">${copy("report_sheet.reason_label")}</legend>
            ${REASONS.map(
              (reason) => html`<label class="flex items-center gap-2 py-1 text-sm text-fg">
                <input
                  type="radio"
                  name="report-reason"
                  value=${reason}
                  data-report-reason
                  ?checked=${state.reason === reason}
                  @change=${() => {
                    state.reason = reason;
                    paint();
                  }}
                />
                ${reasonText(reason)}
              </label>`,
            )}
          </fieldset>
          ${note}
          ${
            identity === ""
              ? nothing
              : html`<label class="mt-3 flex items-center gap-2 text-sm text-fg">
                <input
                  type="checkbox"
                  data-report-block
                  ?checked=${state.alsoBlock}
                  @change=${(e: Event) => {
                    state.alsoBlock = (e.target as HTMLInputElement).checked;
                  }}
                />
                ${copy("report_sheet.also_block", { name })}
              </label>`
          }
          ${mailLine}
          <div class="mt-4 flex justify-end gap-2">
            <button class="ui-btn-ghost" type="button" data-dismiss @click=${close}>
              ${copy("invite.cancel")}
            </button>
            ${send}
          </div>
        </div>
      </dialog>`,
      host,
    );
  }

  paint();
}
