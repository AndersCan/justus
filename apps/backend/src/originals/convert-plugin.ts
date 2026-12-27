import { CoreError, definePlugin, ErrorCode } from "@ekrooh/bare/core";
import { convertSpecs } from "@justus/core";

/** `justus.convert` is a call from the backend to the phone. Answered here, so that one from the page never gets there. */
export function createConvertPlugin() {
  return definePlugin("justus.convert", convertSpecs, {
    capabilities: [],
    invoke: {
      toJpeg: () =>
        Promise.resolve([
          new CoreError(ErrorCode.UNSUPPORTED_EVENT, "Only the backend asks for a JPEG"),
          null,
        ]),
    },
  });
}
