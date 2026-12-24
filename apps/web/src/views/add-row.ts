import { html, nothing } from "lit-html";
import { copy, t } from "../copy/copy";

interface AddRow {
  /** Names the row's buttons for a screen reader. */
  id: string;
  title: string;
  /** What is happening to it, or how it ended. */
  text: string;
  picture: unknown;
  /** Unset while it waits, and once it has ended. */
  progress?: { value: number; max: number };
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
        <p id=${titleId(id)} class="truncate text-sm font-medium text-fg">${title}</p>
        <p class="text-sm text-muted [overflow-wrap:anywhere]">${row.text}</p>
      </div>
      ${row.action ?? nothing}
    </div>
    ${progress ? progressBar(title, progress) : nothing}${row.more ?? nothing}${endedButtons(row)}
  </div></li>`;
}

function titleId(id: string): string {
  return `add-row-${id}`;
}

function endedButtons(row: AddRow) {
  const { id, dismiss, retry } = row;
  if (!dismiss) {
    return nothing;
  }
  return html`<div class="mt-2 flex justify-end gap-2">
    <button class="ui-btn-ghost min-h-11" aria-describedby=${titleId(id)} @click=${dismiss}>
      ${t("gallery.dismiss")}
    </button>
    ${
      retry
        ? html`<button
            class="ui-btn-primary min-h-11"
            aria-label=${retry.label}
            @click=${() => retry.press()}
          >
            ${t("gallery.retry")}
          </button>`
        : nothing
    }
  </div>`;
}

function progressBar(title: string, progress: { value: number; max: number }) {
  const { value, max } = progress;
  return html`<div
    class="mt-2 h-1.5 overflow-hidden rounded-full bg-subtle"
    role="progressbar"
    aria-label=${copy("video_add.adding_name", { name: title })}
    aria-valuemin="0"
    aria-valuemax=${max}
    aria-valuenow=${value}
  >
    <div
      class="h-full rounded-full bg-accent transition-all duration-300"
      style="width: ${Math.round((value / max) * 100)}%"
    ></div>
  </div>`;
}
