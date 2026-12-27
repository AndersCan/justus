import { html } from "lit-html";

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
