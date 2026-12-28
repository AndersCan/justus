import { html, type TemplateResult } from "lit-html";
import { ref } from "lit-html/directives/ref.js";
import { t } from "../copy/copy";

interface SheetOptions {
  modal: (el?: Element) => void;
  body: unknown;
}

/** A sheet with its title on top, which a screen reader says again when it changes. */
export function sheet(title: string, options: SheetOptions): TemplateResult {
  return html`<dialog class="ui-sheet-dialog" aria-label=${title} ${ref(options.modal)}>
    <div class="justus-sheet ui-sheet">
      <div role="status">
        <h3 class="text-base font-semibold text-fg [overflow-wrap:anywhere]">${title}</h3>
      </div>
      ${options.body}
    </div>
  </dialog>`;
}

interface CloseOptions {
  close: () => void;
  /** The only thing to do here, so it is the filled button. */
  isMain?: boolean;
}

/** The row with Close, at the end of a sheet. */
export function closeButton(options: CloseOptions): TemplateResult {
  return html`<div class="mt-4 flex justify-end">
    <button
      class=${options.isMain ? "ui-btn-primary" : "ui-btn-ghost"}
      type="button"
      data-dismiss
      @click=${options.close}
    >
      ${t("invite.close")}
    </button>
  </div>`;
}
