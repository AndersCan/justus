import { html, type TemplateResult } from "lit-html";
import { copy } from "../copy/copy";
import { appVersion } from "../utils/app-version";
import { errorReport } from "../utils/error-report";
import { failedCalls, type FailedCalls } from "../utils/failed-calls";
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

/** A closed "Details" disclosure under an error message, with the raw text, the
 * context a bug report needs, and a Copy button. Clicks inside never reach the
 * row or sheet around it. */
export function errorDetails(raw: string, options: ErrorDetailsOptions = {}): TemplateResult {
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
      () => toast(copy("error_details.couldn_t_copy")),
    );
  return html`<details class="mt-2 text-sm" @click=${(event: Event) => event.stopPropagation()}>
    <summary class="cursor-pointer">${copy("error_details.details")}</summary>
    <pre class="break-words whitespace-pre-wrap max-w-full select-text">${report}</pre>
    <button type="button" class="ui-btn-ghost" @click=${copyReport}>${copy("error_details.copy")}</button>
  </details>`;
}
