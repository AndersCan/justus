import type { EventSpec } from "@ekrooh/bare/core";

/** `path` and `out` are absolute paths in the app's own cache folder. */
export type ConvertArgs = {
  path: string;
  out: string;
  /** The JPEG must keep an HDR layer; when it cannot, the answer is `cannot`. */
  hdr: boolean;
};

/**
 * `cannot`: this phone never can. `later`: not now, as it saves battery, is nearly empty and not charging, is short
 * of space or memory, or Justus is not in front.
 */
export type ConvertResult = { result: "made" | "cannot" | "later" };

/** How long a phone may take for one photo; after that the answer counts as `later`. */
export const CONVERT_TIMEOUT_MS = 120_000;

/** Called by the backend on the phone, never by the page. A host without it cannot convert. */
export const convertSpecs = {
  toJpeg: {
    pluginId: "justus.convert",
    name: "convert.toJpeg",
    args: {} as ConvertArgs,
    result: {} as ConvertResult,
    hostTimeoutMs: CONVERT_TIMEOUT_MS,
  },
} as const satisfies Record<string, EventSpec<any, any>>;
