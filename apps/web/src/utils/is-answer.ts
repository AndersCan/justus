import { type CoreError, ErrorCode } from "@ekrooh/bare/core";

const NOT_ANSWERED: readonly string[] = [ErrorCode.TIMEOUT, ErrorCode.TRANSPORT_ERROR];

/** Whether the backend said no. When it is late or the connection is lost, what was asked can still happen. */
export function isAnswer(error: Pick<CoreError, "code">): boolean {
  return !NOT_ANSWERED.includes(error.code);
}
