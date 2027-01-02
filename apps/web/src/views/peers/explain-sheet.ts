import { watch } from "@mantaq/lit";
import { html, nothing, svg, type SVGTemplateResult, type TemplateResult } from "lit-html";
import { copy, t } from "../../copy/copy";
import { explain, explainActor } from "../../machines/peers/explain";
import { iconButton } from "#design/components/icon-button.ts";
import { modalDialog } from "../modal-dialog";
import { closeButton, sheet } from "../titled-sheet";
import { brokenLine } from "./broken-line";
import "./peers.css";

/** The drawings are 52 by 24 units, with a line across the middle. */
const DRAWING_WIDTH = 52;
const DRAWING_HEIGHT = 24;
const LINE_Y = 12;
const LINE_FROM = 4;
const LINE_TO = 48;
const DOT_XS = [10, 26, 42];
const DOT_RADIUS = 2.2;
/** The example count for the status word; the real count varies. */
const EXAMPLE_PHOTOS = 3;

/** The question mark in a circle, drawn like the app's other icons. */
const helpIcon = html`<svg
  width="20"
  height="20"
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <circle cx="12" cy="12" r="10" />
  <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3" />
  <path d="M12 17h.01" />
</svg>`;

/** The question mark beside the Peers title; the sheet it opens gets focus back here. */
let opener: HTMLElement | undefined;
const explainModal = modalDialog(() => opener);

function openTapped(event: Event) {
  opener = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined;
  explain.open();
}

/** The icon-only button at the right of the Peers title, with the name of the sheet. */
export function explainButton(): TemplateResult {
  return iconButton({
    label: copy("peers.explain_title"),
    icon: helpIcon,
    variant: "ghost",
    tone: "neutral",
    size: "md",
    radius: "full",
    onClick: openTapped,
  });
}

/** A drawing's frame, the same as the page's: hidden from screen readers, as the rows say it in words. */
function drawingOf(body: SVGTemplateResult): TemplateResult {
  return html`<svg
    class="peer-drawing shrink-0"
    width=${DRAWING_WIDTH}
    height=${DRAWING_HEIGHT}
    viewBox="0 0 ${DRAWING_WIDTH} ${DRAWING_HEIGHT}"
    style="width:${DRAWING_WIDTH}px;height:${DRAWING_HEIGHT}px"
    aria-hidden="true"
  >
    ${body}
  </svg>`;
}

/** Three dots on a row, the middle one lit: the computers that help find peers. */
function dotsDrawing(): TemplateResult {
  return drawingOf(
    svg`${DOT_XS.map((x, index) =>
      index === 1
        ? svg`<circle class="peer-dot peer-dot-lit" cx=${x} cy=${LINE_Y} r=${DOT_RADIUS} />`
        : svg`<circle class="peer-dot" cx=${x} cy=${LINE_Y} r=${DOT_RADIUS} />`,
    )}`,
  );
}

/** An open line with marks running along it, as while photos move. */
function openDrawing(): TemplateResult {
  return drawingOf(svg`<line
      class="peer-line-open"
      x1=${LINE_FROM}
      y1=${LINE_Y}
      x2=${LINE_TO}
      y2=${LINE_Y}
      stroke-width="4"
    ></line>
    <line
      class="peer-line-flow"
      x1=${LINE_FROM}
      y1=${LINE_Y}
      x2=${LINE_TO}
      y2=${LINE_Y}
      stroke-width="2"
    ></line>`);
}

/** A dashed line that stands still while the try is under way. */
function tryingDrawing(): TemplateResult {
  return drawingOf(svg`<line
    class="peer-line-trying"
    x1=${LINE_FROM}
    y1=${LINE_Y}
    x2=${LINE_TO}
    y2=${LINE_Y}
    stroke-width="2"
  ></line>`);
}

/** The line as the page draws it where it broke: reached, missed and the cross, from the page's own drawing. */
function brokenDrawing(): TemplateResult {
  return drawingOf(
    brokenLine({ x: LINE_FROM, y: LINE_Y }, { to: { x: LINE_TO, y: LINE_Y }, side: "between" }),
  );
}

/** One row: a drawing or nothing at the left, then the text. */
function rowOf(drawing: TemplateResult | typeof nothing, body: TemplateResult): TemplateResult {
  return html`<li class="flex items-start gap-3 py-3">
    ${drawing}
    <div class="min-w-0 text-sm text-fg">${body}</div>
  </li>`;
}

/** A status with its word from the app, and what it means beneath. */
function statusRow(word: TemplateResult, meaning: TemplateResult): TemplateResult {
  return rowOf(
    nothing,
    html`<p class="font-semibold">${word}</p>
      <p class="mt-1 text-muted">${meaning}</p>`,
  );
}

/** What the Peers page shows, row by row: the drawings, then the statuses with their words. */
export function explainBody(): TemplateResult {
  return html`<ul role="list" class="mt-3 divide-y divide-line" data-explain-list>
    ${rowOf(
      dotsDrawing(),
      html`<p>${t("peers.explain_dots")} ${t("peers.explain_dots_lit")}</p>
        <p class="mt-1">${t("peers.explain_dots_photos")}</p>`,
    )}
    ${rowOf(openDrawing(), html`<p>${t("peers.explain_connected")}</p>`)}
    ${rowOf(tryingDrawing(), html`<p>${t("peers.explain_trying")}</p>`)}
    ${rowOf(brokenDrawing(), html`<p>${t("peers.explain_broken")}</p>`)}
    ${statusRow(
      t("own_computers.photos_left_here", { n: EXAMPLE_PHOTOS }),
      t("peers.explain_photos_left"),
    )}
    ${statusRow(t("own_computers.has_everything_here"), t("peers.explain_has_everything"))}
    ${statusRow(t("peers.not_found"), t("peers.explain_not_found"))}
  </ul>`;
}

/** The sheet with the explanation, or nothing while it is closed. */
export function explainSheetView(): TemplateResult {
  const view = watch(explainActor, ({ path }) => {
    if (path[0] !== "open") return nothing;
    return sheet(copy("peers.explain_title"), {
      modal: explainModal,
      body: html`${explainBody()}${closeButton({ close: explain.close })}`,
      startsOnTitle: true,
    });
  });
  return html`${view}`;
}
