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
  /** Which side of the job the error came from. */
  during?: "read" | "write";
  /** Removed from the detail, so the log never holds a file name. */
  fileName?: string;
}

const DETAIL_LIMIT = 200;
const UNREADABLE_NAMES: readonly string[] = ["NotReadableError", "NotFoundError"];

export function toFailure(error: unknown, context: FailureContext = {}): VideoEncoderFailure {
  if (error instanceof EncoderError) {
    return { error: error.code, detail: redact(error.message, context) };
  }
  const name = error instanceof Error ? error.name : "UnknownError";
  const message = error instanceof Error ? error.message : String(error);
  const detail = redact(`${name}: ${message}`, context);
  return { error: codeFor(name, context), detail };
}

function codeFor(name: string, context: FailureContext): VideoEncoderErrorCode {
  if (name === "QuotaExceededError" && context.during === "write") {
    return "no-space";
  }
  if (context.during === "read" && UNREADABLE_NAMES.includes(name)) {
    return "unreadable";
  }
  return "failed";
}

function redact(text: string, context: FailureContext): string {
  const fileName = context.fileName ?? "";
  const hidden = fileName.length > 0 ? text.split(fileName).join("<file>") : text;
  return hidden.slice(0, DETAIL_LIMIT);
}
