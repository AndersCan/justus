import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import { memberColor } from "../utils/palette";
import { gridMotion } from "./grid-motion";

function dotClass(fill: string | undefined): string {
  return fill === undefined ? "ui-presence-dot-none" : "ui-presence-dot";
}

/** People as a coloured dot and a name each, kept by person so a join or removal animates only theirs. */
export function presenceDots(
  people: readonly { key: string; name: string; color?: number }[],
  albumId: string,
) {
  return html`<span
    class="contents"
    data-presence-dots
    ${gridMotion({ keys: people.map((m) => m.key), settle: albumId })}
  >
    ${repeat(
      people,
      (m) => m.key,
      (m) => {
        const fill = memberColor(m.color);
        return html`<span class="inline-flex min-w-0 max-w-full items-center gap-1.5" data-motion-key=${m.key}
          ><span
            class="${dotClass(fill)} shrink-0"
            style=${fill === undefined ? nothing : `background:${fill};`}
            aria-hidden="true"
          ></span
          ><span class="truncate">${m.name}</span></span
        >`;
      },
    )}
  </span>`;
}
