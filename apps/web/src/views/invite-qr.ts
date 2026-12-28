import { html, nothing, type TemplateResult } from "lit-html";
import { copy, t } from "../copy/copy";
import { qrPath } from "../utils/qr";

interface QrPartOptions {
  /** The live link; missing while it is being made. */
  link: string | undefined;
  /** A computer takes the requests, so the Admin's phone may be off. */
  hasComputer: boolean;
}

/** The QR code of the live link, or a box of the same size while it is made. */
export function qrCodePart(options: QrPartOptions): TemplateResult {
  const { link, hasComputer } = options;
  const picture = qrPicture(link, { label: copy("invite.qr_code_for_the_invite") });
  const openNote = hasComputer ? nothing : t("invite.you_both_need_justus_open");
  return html`${picture}
    <p class="mt-2 text-center text-sm text-muted">
      ${t("invite.they_scan_this_with_their")} ${openNote}
    </p>`;
}

interface QrPictureOptions {
  /** What a screen reader says. */
  label: string;
}

/** The link as a black square-module path on white, with a two-module margin; a box with a spinner while there is no link yet. */
export function qrPicture(link: string | undefined, options: QrPictureOptions): TemplateResult {
  if (!link) {
    return html`<div
      class="mx-auto grid aspect-square w-64 max-w-full place-items-center rounded-xl bg-white"
      aria-busy="true"
    >
      <span
        class="h-8 w-8 animate-spin rounded-full border-3 border-solid border-line border-t-accent motion-reduce:animate-none"
      ></span>
    </div>`;
  }
  const { label } = options;
  const { size, d } = qrPath(link);
  const edge = size + 4;
  const viewBox = `-2 -2 ${edge} ${edge}`;
  return html`<svg
    class="mx-auto h-auto w-64 max-w-full rounded-xl bg-white"
    viewBox=${viewBox}
    role="img"
    aria-label=${label}
    shape-rendering="crispEdges"
  >
    <path d="${d}" fill="#000" />
  </svg>`;
}
