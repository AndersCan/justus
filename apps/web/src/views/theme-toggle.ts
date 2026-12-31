import { html } from "lit-html";
import { watch } from "@mantaq/lit";
import { prefs, prefsActor } from "../machines/prefs-machine";
import type { Theme } from "../utils/theme";

import { copy } from "../copy/copy";
const OPTIONS: { value: Theme; label: string; hint: string }[] = [
  {
    value: "system",
    label: copy("theme_toggle.auto"),
    hint: copy("theme_toggle.follows_your_device"),
  },
  { value: "light", label: copy("theme_toggle.light"), hint: copy("theme_toggle.always_light") },
  { value: "dark", label: copy("theme_toggle.dark"), hint: copy("theme_toggle.always_dark") },
];

/** Auto / Light / Dark choice. Persists via `prefs.setTheme`. */
export function themeSetting() {
  return watch(
    prefsActor,
    ({ context: { theme } }) => html`<div
      class="grid grid-cols-3 gap-2"
      role="radiogroup"
      aria-label=${copy("theme_toggle.theme")}
    >
      ${OPTIONS.map(
        (o) => html`<button
          type="button"
          role="radio"
          aria-checked=${o.value === theme ? "true" : "false"}
          title=${o.hint}
          class=${o.value === theme ? "ui-radio-card-checked" : "ui-radio-card"}
          @click=${() => {
            prefs.setTheme(o.value);
          }}
        >
          ${o.label}
        </button>`,
      )}
    </div>`,
  );
}
