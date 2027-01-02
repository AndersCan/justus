import { html, nothing, render, type TemplateResult } from "lit-html";

import { button } from "#design/components/button.ts";

import { copy } from "../copy/copy";
import { readId } from "../machines/device-ids/device-ids";
import { askedAboutId } from "./asked-about-id";
/** Warm confirmation dialog. Resolves true when the confirm button is
 * pressed, false on Keep / Escape / backdrop tap / close. Renders into its own
 * host so the calling view keeps its DOM untouched. */

let detailIds = 0;

/** A person or computer the question is about: their ID shows under the title, so two of one name differ. */
export interface AskedAbout {
  /** Unset for a member on an older app. */
  identity: string | undefined;
  /** As the title says it. */
  name: string;
}

type ConfirmOptions = {
  title: string;
  detail?: string;
  /** Each one's ID is shown, read as the question opens. */
  about?: readonly AskedAbout[];
  confirmLabel: string;
  /** The button that backs out; defaults to Keep. */
  cancelLabel?: string;
  tone?: "danger";
};

/** Like confirmAction, plus a box that starts unticked; `checked` is the box when the confirm button was pressed. */
export function confirmWithCheckbox(
  options: ConfirmOptions & { checkboxLabel: string; checkboxHint: string },
): Promise<{ ok: boolean; checked: boolean }> {
  return openConfirm(options);
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return openConfirm(options).then((answer) => answer.ok);
}

/** Tells the person something they should not miss; OK, Escape and a tap outside all close it. */
export function showNotice(options: Pick<ConfirmOptions, "title" | "detail">): void {
  void openConfirm({ ...options, cancelLabel: copy("invite.ok") });
}

interface AskedBlocksOptions {
  /** One element id per entry of `about`, in the same order. */
  ids: readonly string[];
}

/** One ID block per person the question is about, in the order of `about`. */
function askedBlocks(about: readonly AskedAbout[], options: AskedBlocksOptions): TemplateResult[] {
  return about.map((entry, i) => askedAboutId({ about: entry, id: options.ids[i] }));
}

function openConfirm(
  options: Omit<ConfirmOptions, "confirmLabel"> & {
    /** Missing for a notice, which has nothing to confirm. */
    confirmLabel?: string;
    checkboxLabel?: string;
    checkboxHint?: string;
  },
): Promise<{ ok: boolean; checked: boolean }> {
  return new Promise((resolve) => {
    const host = document.createElement("div");
    const detailId = `confirm-detail-${++detailIds}`;
    const hintId = `${detailId}-hint`;
    const about = options.about ?? [];
    const aboutIds = about.map((_, i) => `${detailId}-about-${i}`);
    for (const { identity } of about) {
      if (identity !== undefined) void readId(identity);
    }
    document.body.appendChild(host);
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let ok = false;
    let checked = false;
    const dialog = () =>
      host.querySelector("wa-dialog") as (HTMLElement & { open: boolean }) | null;
    const finish = (value: boolean) => {
      ok = value;
      checked = value && host.querySelector("input")?.checked === true;
      const el = dialog();
      if (el) el.open = false;
    };
    const onAfterHide = (e: Event) => {
      if (e.target !== e.currentTarget) return;
      render(null, host);
      host.remove();
      previouslyFocused?.focus();
      resolve({ ok, checked });
    };
    const checkbox = options.checkboxLabel
      ? html`<label class="mt-3 flex cursor-pointer items-start gap-2 text-sm font-medium text-fg">
            <input
              class="mt-0.5 h-5 w-5 shrink-0"
              type="checkbox"
              aria-describedby=${hintId}
            />
            <span class="min-w-0 break-words">${options.checkboxLabel}</span>
          </label>
          <p id=${hintId} class="mt-1 pl-7 text-xs text-muted">${options.checkboxHint}</p>`
      : nothing;
    const confirmVariant = options.tone ?? "action";
    const confirmButton = options.confirmLabel
      ? button({
          label: options.confirmLabel,
          variant: confirmVariant,
          size: "lg",
          onClick: () => finish(true),
        })
      : nothing;
    // without-header: the built-in close X loads a data: icon,
    // which the CSP blocks. Keep, Escape and a tap outside all close it.
    render(
      html`
        <wa-dialog
          label=${options.title}
          without-header
          light-dismiss
          open
          @wa-after-hide=${onAfterHide}
        >
          <h3 class="break-words text-base font-semibold text-fg">${options.title}</h3>
          ${options.detail ? html`<p id=${detailId} class="whitespace-pre-line text-sm text-muted">${options.detail}</p>` : null}
          ${askedBlocks(about, { ids: aboutIds })}
          ${checkbox}
          <div slot="footer" class="flex flex-wrap justify-end gap-2">
            ${button({
              label: options.cancelLabel ?? copy("confirm.keep"),
              variant: "default",
              size: "lg",
              onClick: () => finish(false),
            })}
            ${confirmButton}
          </div>
        </wa-dialog>
      `,
      host,
    );
    // A screen reader says the sheet's text with Keep, where focus lands.
    const describedBy = [options.detail ? detailId : undefined, ...aboutIds]
      .filter((id) => id !== undefined)
      .join(" ");
    if (describedBy) {
      host.querySelector("[slot=footer]>button")?.setAttribute("aria-describedby", describedBy);
    }
    // The dialog's own autofocus can run before it is upgraded.
    requestAnimationFrame(() => {
      requestAnimationFrame(() => host.querySelector<HTMLElement>("[slot=footer]>button")?.focus());
    });
  });
}
