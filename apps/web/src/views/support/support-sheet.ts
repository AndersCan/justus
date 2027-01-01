import { watch } from "@mantaq/lit";
import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { support, supportActor } from "../../machines/support/support";
import type { SupportContext } from "../../machines/support/support-machine";
import { reportedMobileData } from "../../network/this-network";
import { appVersion } from "../../utils/app-version";
import { modalDialog } from "../modal-dialog";
import { toast } from "../toast";
import { closeButton, sheet } from "../titled-sheet";
import { supportMail, supportReport } from "./support-report";

/** The grey button that opens the sheet: on a peer's sheet and under the questions of Help. Carries `data-support`. */
export function supportButton(options: SupportButtonOptions): TemplateResult {
  return html`<button
    class="ui-btn-ghost"
    type="button"
    data-support
    @click=${options.open}
  >
    ${t("support.contact")}
  </button>`;
}

interface SupportButtonOptions {
  open: () => void;
}

export interface SupportBodyOptions {
  /** Writes to the clipboard; rejects when it can't. */
  writeClipboard: (text: string) => Promise<void>;
  isOnMobileData: boolean | undefined;
  version: string;
  userAgent: string;
}

/**
 * The report, which the person reads before it goes, then the ways to hand it over. The mail link has no `target`: the
 * phones' shells open a plain mailto link in the mail app.
 */
export function supportBody(context: SupportContext, options: SupportBodyOptions): TemplateResult {
  const report = supportReport({
    peers: context.peers,
    aboutId: context.aboutId,
    isOnMobileData: options.isOnMobileData,
    at: context.at,
    version: options.version,
    userAgent: options.userAgent,
  });
  const mail = supportMail(report, { subject: copy("support.mail_subject") });
  function copyReport() {
    return options.writeClipboard(report).then(
      () => toast(copy("error_details.copied")),
      () => toast(copy("logs.couldn_t_copy_select_and")),
    );
  }
  return html`<pre
      class="mt-4 ui-card p-4 font-sans text-sm text-fg select-text whitespace-pre-wrap [overflow-wrap:anywhere]"
      data-support-report
    >${report}</pre>
    <div class="mt-4 space-y-2">
      <a
        class="ui-btn-primary flex w-full items-center justify-center"
        data-support-mail
        href=${mail}
        >${t("support.send")}</a
      >
      <button
        class="ui-btn-ghost w-full"
        type="button"
        data-support-copy
        @click=${copyReport}
      >
        ${t("error_details.copy_details")}
      </button>
    </div>`;
}

const modal = modalDialog();

function bodyOptions(): SupportBodyOptions {
  return {
    writeClipboard: (text: string) => navigator.clipboard.writeText(text),
    isOnMobileData: reportedMobileData(),
    version: appVersion,
    userAgent: navigator.userAgent,
  };
}

/** The Contact support sheet. While the phone is asked there is no report yet, and so nothing to send. */
export function supportSheetView(): TemplateResult {
  const view = watch(supportActor, ({ context, path }) => {
    const isShowing = path[0] === "showingReport";
    if (!isShowing && path[0] !== "reading") return nothing;
    const body = isShowing ? supportBody(context, bodyOptions()) : nothing;
    return sheet(copy("support.contact"), {
      modal,
      body: html`${body}${closeButton({ close: support.close })}`,
      startsOnTitle: true,
    });
  });
  return html`${view}`;
}
