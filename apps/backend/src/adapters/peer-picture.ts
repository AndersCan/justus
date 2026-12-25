import { type CoreError, err, ok } from "@ekrooh/bare/core";
import c from "compact-encoding";
import Protomux from "protomux";

/** Protomux protocol carrying a profile picture: JPEG bytes, or an empty message for none. Never renamed. */
export const PICTURE_PROTOCOL = "justus/picture";

/** Largest picture the channel carries. A larger message is ignored by the receiver. */
export const MAX_PICTURE_BYTES = 48 * 1024;

export const PICTURE_NOT_JPEG = "justus.picture/not-jpeg";

/** True for bytes this channel carries: a JPEG (FF D8 FF) within the cap. */
export function isPictureBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 3 &&
    bytes.length <= MAX_PICTURE_BYTES &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  );
}

export type PictureChannel = {
  /** Sends now, or on open. Nothing after close. A non-JPEG or oversized picture is refused. */
  send(picture: Uint8Array | null): [CoreError, null] | [null, Record<string, never>];
};

export interface PictureOptions {
  conn: unknown;
  /** `null`: the peer has no picture. */
  onPicture(picture: Uint8Array | null): void;
  /** A message over the cap or not a JPEG. Never handed on. */
  onIgnored?(bytes: Uint8Array): void;
}

/**
 * Sends and receives one profile picture per connection.
 * The channel does not decide who may see a picture: the caller sends only to peers it has proven and who share an album with it.
 * Only the latest picture is kept until the channel opens. A peer without this protocol never opens it, which is harmless.
 */
export function openPicture(options: PictureOptions): PictureChannel {
  const { conn, onPicture, onIgnored = () => {} } = options;
  let open = false;
  let closed = false;
  /** undefined: nothing to send yet. */
  let latest: Uint8Array | null | undefined;
  let message: { send(value: Uint8Array | null): boolean } | null = null;

  const channel = Protomux.from(conn).createChannel({
    protocol: PICTURE_PROTOCOL,
    unique: true,
    onopen() {
      open = true;
      if (latest !== undefined) message?.send(latest);
    },
    onclose() {
      closed = true;
    },
  });
  // Already open on this connection.
  if (!channel) return { send: () => ok({}) };

  message = channel.addMessage({
    encoding: c.buffer,
    onmessage: (bytes: Uint8Array | null) => {
      if (bytes === null || bytes.length === 0) return onPicture(null);
      if (isPictureBytes(bytes)) return onPicture(bytes);
      onIgnored(bytes);
    },
  });
  channel.open();

  return {
    send(picture) {
      if (closed) return ok({});
      if (picture !== null && !isPictureBytes(picture)) {
        return err(PICTURE_NOT_JPEG, "picture is not a JPEG within the size cap");
      }
      latest = picture;
      if (open) message?.send(picture);
      return ok({});
    },
  };
}
