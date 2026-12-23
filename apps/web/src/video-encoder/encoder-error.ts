import type { VideoEncoderErrorCode, VideoEncoderFailure } from "@justus/core";

export class EncoderError extends Error {
  readonly code: VideoEncoderErrorCode;

  constructor(code: VideoEncoderErrorCode, detail?: string) {
    super(detail ?? code);
    this.name = "EncoderError";
    this.code = code;
  }
}

export interface FailureContext {
  /** Removed from the detail, so the log never holds a file name. */
  fileName?: string;
}

const DETAIL_LIMIT = 200;
/** What a browser says about a file it may not read, that is gone, or that is stored online only. It does not tell these apart. */
const NO_ACCESS_NAMES: readonly string[] = ["NotReadableError", "NotFoundError", "NotAllowedError"];

export function toFailure(error: unknown, context: FailureContext = {}): VideoEncoderFailure {
  if (error instanceof EncoderError) {
    return { error: error.code, detail: redact(error.message, context) };
  }
  const name = error instanceof Error ? error.name : "UnknownError";
  const message = error instanceof Error ? error.message : String(error);
  const detail = redact(`${name}: ${message}`, context);
  return { error: codeFor(name), detail };
}

function codeFor(name: string): VideoEncoderErrorCode {
  return NO_ACCESS_NAMES.includes(name) ? "no-access" : "failed";
}

/** Whether the browser refused to hand over the file, whatever is in it. */
export function isWithoutAccess(error: unknown): boolean {
  return error instanceof Error && codeFor(error.name) === "no-access";
}

function redact(text: string, context: FailureContext): string {
  const fileName = context.fileName ?? "";
  const hidden = fileName.length > 0 ? text.split(fileName).join("<file>") : text;
  return hidden.slice(0, DETAIL_LIMIT);
}
