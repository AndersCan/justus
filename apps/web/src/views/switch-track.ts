import { html } from "lit-html";

/** A row in Settings that is a switch: its words, then the drawn part. */
export const SWITCH_ROW =
  "ui-focus flex min-h-11 w-full items-center justify-between gap-4 border-0 bg-transparent text-left text-sm font-medium text-fg [overflow-wrap:anywhere] disabled:opacity-50";

/** The drawn part of a switch at the end of its row; the button around it says on or off to a screen reader. */
export function switchTrack(isOn: boolean) {
  const track = isOn ? "bg-accent border-accent" : "bg-surface border-muted";
  const knob = isOn ? "translate-x-5 bg-white" : "bg-muted";
  return html`<span
    class="h-7 w-12 shrink-0 rounded-full border-2 border-solid p-0.5 ${track}"
    aria-hidden="true"
  >
    <span class="block h-5 w-5 rounded-full transition ${knob}"></span>
  </span>`;
}
