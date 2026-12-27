import { html, nothing } from "lit-html";
import { copy, t } from "../copy/copy";

interface AddRow {
  /** Names the row's buttons for a screen reader. */
  id: string;
  /** Unset when the text says it all. */
  title?: string;
  /** What is happening to it, or how it ended. */
  text: string;
  /** A screen reader says the text when it appears. */
  isTextStatus?: boolean;
  picture: unknown;
  /** Unset while it waits, and once it has ended. */
  progress?: { value: number; max: number };
  /** Names the bar for a screen reader, when the title would not read well. */
  barName?: string;
  /** Not everything went in. */
  hasFailed: boolean;
  /** A screen reader says it at once. Videos are announced elsewhere. */
  isAlert?: boolean;
  /** Beside the title. */
  action?: unknown;
  /** Under it. */
  more?: unknown;
  /** Set on the row that can be closed. */
  dismiss?: (() => void) | undefined;
  retry?: { label: string; press(): void } | undefined;
}

/** One row of the list of what is being added: the photos of a pick, or one video. */
export function addRow(row: AddRow) {
  const { id, title, picture, progress, hasFailed } = row;
  const ring = hasFailed ? "ring-danger/40" : "ring-line";
  return html`<li
    class="rounded-2xl bg-surface p-3 ring-1 ${ring}"
    data-add-row=${id}
  ><div role=${row.isAlert ? "alert" : nothing}>
    <div class="flex flex-wrap items-center gap-3">
      <div
        class="flex size-12 shrink-0 items-center justify-center self-start overflow-hidden rounded-xl bg-subtle text-muted"
        aria-hidden="true"
      >
        ${picture}
      </div>
      <div class="min-w-0 flex-1 basis-[8ch]">
        ${
          title === undefined
            ? html`<p id=${titleId(id)} class="text-sm text-fg [overflow-wrap:anywhere]">${row.text}</p>`
            : html`<p id=${titleId(id)} class="truncate text-sm font-medium text-fg">${title}</p>
                <p class="text-sm text-muted [overflow-wrap:anywhere]" role=${row.isTextStatus ? "status" : nothing}>${row.text}</p>`
        }
      </div>
      ${row.action ?? nothing}${hasFailed ? nothing : dismissButton(row)}
    </div>
    ${progress ? progressBar(row.barName ?? copy("video_add.adding_name", { name: title ?? row.text }), progress) : nothing}${row.more ?? nothing}${hasFailed ? failedButtons(row) : nothing}
  </div></li>`;
}

function titleId(id: string): string {
  return `add-row-${id}`;
}

function dismissButton(row: AddRow) {
  return row.dismiss
    ? html`<button
        class="ui-btn-ghost ml-auto min-h-11 shrink-0"
        aria-describedby=${titleId(row.id)}
        @click=${row.dismiss}
      >
        ${t("gallery.dismiss")}
      </button>`
    : nothing;
}

/** Under the reason, which needs the width. */
function failedButtons(row: AddRow) {
  const { retry } = row;
  const retryButton = retry
    ? html`<button
        class="ui-btn-primary min-h-11"
        aria-label=${retry.label}
        @click=${() => retry.press()}
      >
        ${t("error_banner.retry")}
      </button>`
    : nothing;
  return html`<div class="mt-2 flex justify-end gap-2">${dismissButton(row)}${retryButton}</div>`;
}

export function progressBar(name: string, progress: { value: number; max: number }) {
  const { value, max } = progress;
  return html`<div
    class="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle"
    role="progressbar"
    aria-label=${name}
    aria-valuemin="0"
    aria-valuemax=${max}
    aria-valuenow=${value}
  >
    <div
      class="h-full rounded-full bg-accent transition-[width] duration-150 ease-linear motion-reduce:transition-none"
      style="width: ${Math.round((value / max) * 100)}%"
    ></div>
  </div>`;
}
