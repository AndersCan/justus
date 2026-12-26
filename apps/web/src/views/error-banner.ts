import { html, type TemplateResult } from "lit-html";
import { reconnect } from "../transport";
import { friendlyError } from "../utils/friendly-error";
import { errorDetails } from "./error-details";

import { t } from "../copy/copy";
interface ErrorBannerOptions {
  /** What did not happen, shown when the message is not a known one. */
  whatFailed: string;
  onRetry?: () => void;
  onReload?: () => void;
}

/** Error banner shared by the gallery and sync views; says what failed, holds the raw
 * text under Details, shows a retry button
 * when the view is in its recoverable error state (pass a handler then), which
 * first brings a stopped connection back, and
 * a reload button when the underlying actor is dead (mantaq `__error`), where
 * retrying is a no-op. */
export function errorBanner(
  error: string | null,
  options: ErrorBannerOptions,
): TemplateResult | null {
  if (!error) return null;
  const { whatFailed, onRetry, onReload } = options;
  /** Without a connection, asking again alone would only fail again. */
  function reconnectAndRetry() {
    reconnect();
    onRetry?.();
  }
  return html`<div class="ui-error-banner" role="alert">
    ${friendlyError(error, whatFailed)}
    ${
      onReload
        ? html`<button class="ui-error-banner-action" @click=${onReload}>
            ${t("error_banner.reload_app")}
          </button>`
        : null
    }
    ${
      onRetry
        ? html`<button class="ui-error-banner-action" @click=${reconnectAndRetry}>
            ${t("error_banner.retry")}
          </button>`
        : null
    }
    ${errorDetails(error)}
  </div>`;
}
