import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
import { appVersion } from "../utils/app-version";
import { errorReport } from "../utils/error-report";
import { failedCalls, type FailedCalls } from "../utils/failed-calls";
import { friendlyError } from "../utils/friendly-error";
import { toast } from "./toast";

export interface ErrorDetailsOptions {
  /** Writes the report to the clipboard; defaults to the browser clipboard. */
  writeClipboard?: (text: string) => Promise<void>;
  /** The app version to print; defaults to the store version. */
  version?: string;
  /** The phone's user agent to print; defaults to the browser's. */
  userAgent?: string;
  /** Where the failed call behind the message is looked up; defaults to the shared record. */
  failed?: Pick<FailedCalls, "find">;
}

/** The report for one raw message, and the function that copies it. */
function reportOf(raw: string, options: ErrorDetailsOptions) {
  const writeClipboard =
    options.writeClipboard ?? ((text: string) => navigator.clipboard.writeText(text));
  const found = (options.failed ?? failedCalls).find(raw);
  const report = errorReport({
    raw,
    call: found?.call,
    at: found?.at,
    version: options.version ?? appVersion,
    userAgent: options.userAgent ?? navigator.userAgent,
  });
  const copyReport = () =>
    writeClipboard(report).then(
      () => toast(copy("error_details.copied")),
      () => toast(copy("logs.couldn_t_copy_select_and")),
    );
  return { report, copyReport };
}

/** The button on an error toast, which has no room for a disclosure: copies the same report. */
export function copyDetailsAction(raw: string, options: ErrorDetailsOptions = {}) {
  const { copyReport } = reportOf(raw, options);
  return { label: copy("error_details.copy_details"), run: () => void copyReport() };
}

/** A closed "Details" disclosure under an error message, with the raw text, the
 * context a bug report needs, and a Copy button. Clicks inside never reach the
 * row or sheet around it. */
export function errorDetails(raw: string, options: ErrorDetailsOptions = {}): TemplateResult {
  const { report, copyReport } = reportOf(raw, options);
  return html`<details
    class="text-sm"
    data-error-details
    @click=${(event: Event) => event.stopPropagation()}
  >
    <summary class="flex min-h-11 cursor-pointer items-center underline">
      ${t("error_details.details")}
    </summary>
    <pre
      class="mb-2 max-w-full select-text whitespace-pre-wrap text-xs text-fg [overflow-wrap:anywhere]"
    >${report}</pre>
    <button type="button" class="ui-btn-ghost" @click=${copyReport}>
      ${t("error_details.copy_details")}
    </button>
  </details>`;
}

/** A red line under the control that failed, with its Details; nothing without an error. */
export function errorLine(raw: string | null, whatFailed: string) {
  if (!raw) return nothing;
  return html`<p class="text-xs text-danger-fg" role="alert">${friendlyError(raw, whatFailed)}</p>
    ${errorDetails(raw)}`;
}
