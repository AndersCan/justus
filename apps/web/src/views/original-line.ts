import { html } from "lit-html";
import type { OriginalFacts } from "@justus/core";
import { copy } from "../copy/copy";
import { videoSize } from "../utils/video-words";

const FILE_TYPES: Record<OriginalFacts["format"], string | undefined> = {
  jpeg: "JPEG",
  heic: "HEIC",
  png: "PNG",
  webp: "WebP",
  other: undefined,
};

/** What Details says of a photo that is kept as it is, in place of its size: "Original · HEIC · 4.2 MB · HDR". A type Justus does not know is left out. */
export function originalLine(original: OriginalFacts) {
  const { format, bytes, hdr } = original;
  const facts = [
    FILE_TYPES[format],
    videoSize(bytes),
    hdr === "yes" ? copy("originals.hdr") : undefined,
  ].filter((fact) => fact !== undefined);
  return html`<p data-original>${copy("originals.file", { facts: facts.join(" · ") })}</p>`;
}
