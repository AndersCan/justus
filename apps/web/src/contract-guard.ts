import { CoreError, type Either, type InvokeEnvelope } from "@ekrooh/bare/core";
import {
  type ClearProgress,
  type DownloadProgress,
  type DownloadSpeed,
  checkClearProgress,
  checkDownloadProgress,
  checkDownloadSpeed,
  checkPhotoChanged,
  checkPhotoResult,
  photoSpecs,
} from "@justus/core";

/** Validates a successful `justus.photos` invoke result against the shared
 * contract. A mismatch is logged with the offending field's path and turned
 * into a failure, so a machine shows its error state instead of rendering
 * garbage. Other plugins and failed invokes pass through untouched. */
export function guardResult<R>(
  envelope: Pick<InvokeEnvelope, "pluginId" | "event">,
  result: Either<CoreError, R>,
): Either<CoreError, R> {
  if (result[0] || envelope.pluginId !== photoSpecs.list.pluginId) return result;
  const message = checkPhotoResult(envelope.event, result[1]);
  if (!message) return result;
  console.error(message);
  return [new CoreError("CONTRACT_VIOLATION", message), null];
}

/** Validates a `photos.changed` push; logs and returns false on a mismatch. */
export function guardPush(args: unknown): boolean {
  const message = checkPhotoChanged(args);
  if (message) console.error(message);
  return message === null;
}

/** Validates a `photos.speed` push; logs and returns false on a mismatch. */
export function guardSpeed(args: unknown): args is DownloadSpeed {
  const message = checkDownloadSpeed(args);
  if (message) console.error(message);
  return message === null;
}

/** Validates a `photos.progress` push; logs and returns false on a mismatch. */
export function guardProgress(args: unknown): args is DownloadProgress {
  const message = checkDownloadProgress(args);
  if (message) console.error(message);
  return message === null;
}

/** Validates a `photos.clearing` push; logs and returns false on a mismatch. */
export function guardClearing(args: unknown): args is ClearProgress {
  const message = checkClearProgress(args);
  if (message) console.error(message);
  return message === null;
}
