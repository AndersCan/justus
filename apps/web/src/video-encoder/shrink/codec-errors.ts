import { EncoderError } from "../encoder-error";

/** For a picture or sound that could not be decoded. */
export function rethrowDecodeError(error: unknown): never {
  throw isCodecTakenBack(error) ? new EncoderError("interrupted", String(error)) : asRead(error);
}

function asRead(error: unknown): unknown {
  const isDecodeError = error instanceof DOMException && error.name === "EncodingError";
  return isDecodeError ? new EncoderError("unreadable", String(error)) : error;
}

/** For a picture or sound that could not be encoded. */
export function rethrowEncodeError(error: unknown): never {
  if (isCodecTakenBack(error)) {
    throw new EncoderError("interrupted", String(error));
  }
  const isCodecError =
    error instanceof DOMException &&
    ["EncodingError", "NotSupportedError", "OperationError"].includes(error.name);
  throw isCodecError ? new EncoderError("cannot-encode", String(error)) : error;
}

/** A browser closes the codecs of a page that sat in the background. */
function isCodecTakenBack(error: unknown): boolean {
  return error instanceof DOMException && error.name === "QuotaExceededError";
}

/** Passes decoded samples on, and names what stopped the decoder. */
export async function* readSamples<Sample>(
  samples: AsyncGenerator<Sample, void, unknown>,
): AsyncGenerator<Sample, void, void> {
  try {
    while (true) {
      const next = await samples.next().catch(rethrowDecodeError);
      if (next.done) {
        return;
      }
      yield next.value;
    }
  } finally {
    await samples.return();
  }
}
