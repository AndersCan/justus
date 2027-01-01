import { html } from "lit-html";

/** The screen of the computer glyph, in its 16 by 16 box. Shared with the drawing of the Peers page. */
export const SCREEN_RECT = { x: 1.5, y: 2.5, width: 13, height: 8.5, rx: 1.5 } as const;
/** The stand under the screen, in the same box. */
export const STAND_PATH = "M8 11v2.5M5 13.5h6";
/** Side of the glyph's box, in its own units; the glyph is centred in it. */
export const GLYPH_BOX = 16;

export interface ComputerBadgeOptions {
  size?: "ui-avatar-sm" | "ui-avatar-md";
}

const GLYPH_SIZE: Record<"ui-avatar-sm" | "ui-avatar-md", string> = {
  "ui-avatar-sm": "size-3.5",
  "ui-avatar-md": "size-5",
};

/** A computer's badge: a rounded square with a screen on its stand, so it never reads as a person's round badge. */
export function computerBadge(options: ComputerBadgeOptions = {}) {
  const size = options.size ?? "ui-avatar-md";
  return html`<span class="${size} shrink-0 ui-avatar-square-outline" data-computers-badge aria-hidden="true">
    <svg
      class=${GLYPH_SIZE[size]}
      viewBox="0 0 ${GLYPH_BOX} ${GLYPH_BOX}"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
    >
      <rect
        x=${SCREEN_RECT.x}
        y=${SCREEN_RECT.y}
        width=${SCREEN_RECT.width}
        height=${SCREEN_RECT.height}
        rx=${SCREEN_RECT.rx}
      ></rect>
      <path d=${STAND_PATH} stroke-linecap="round"></path>
    </svg>
  </span>`;
}
