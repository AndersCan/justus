import { type Either as BareEither, type CoreError, err, ok } from "@ekrooh/bare/core";
import { Either } from "@mantaq/utils";
import c from "compact-encoding";
import Protomux from "protomux";
import type { NoiseConnection } from "./peer-proof";
import {
  type Random,
  XWING_PUBLIC_KEY_BYTES,
  XWING_SEAL_OVERHEAD_BYTES,
  type XwingKeyPair,
  xwingOpen,
  xwingSeal,
} from "./x-wing";

/**
 * Protomux protocol carrying a profile picture. Message 0 is the sender's X-Wing public key; message 1 is a picture
 * sealed to that key by the other side. Never renamed.
 */
export const PICTURE_PROTOCOL = "justus/picture/v2";

/** Largest picture the channel carries. A larger message is ignored by the receiver. */
export const MAX_PICTURE_BYTES = 48 * 1024;

/** Largest sealed message the receiver accepts: a picture plus the seal's overhead. */
const MAX_SEALED_BYTES = MAX_PICTURE_BYTES + XWING_SEAL_OVERHEAD_BYTES;

/**
 * Sealed messages opened per connection; later ones are ignored. Each open runs a post-quantum decapsulation, so
 * without a cap one peer could make us do unbounded work. The next connection brings the latest picture again.
 */
const MAX_OPENS_PER_CONNECTION = 64;

const ASSOCIATED_CONTEXT = "justus-picture/v2";

export const PICTURE_NOT_JPEG = "justus.picture/not-jpeg";

/** Wire form of "no picture": an empty plaintext, sealed like any other picture. */
const NO_PICTURE = new Uint8Array(0);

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

/** `undefined` stands for no picture. */
interface LatestPicture {
  picture: Uint8Array | undefined;
}

interface AssociatedDataOptions {
  sender: "us" | "peer";
}

/**
 * Binds a seal to this connection and to the role of its sender, so it cannot be replayed on another connection
 * or reflected back to the phone that made it.
 */
function associatedData(conn: PictureConnection, options: AssociatedDataOptions): Uint8Array {
  const initiator = options.sender === "us" ? conn.isInitiator : !conn.isInitiator;
  return Buffer.concat([
    Buffer.from(ASSOCIATED_CONTEXT),
    Buffer.from([0, initiator ? 1 : 0]),
    conn.handshakeHash,
  ]);
}

export type PictureChannel = {
  /**
   * Sends now, or once the peer's key has arrived. Nothing after close. `undefined` removes the picture. A non-JPEG or
   * oversized picture is refused.
   */
  send(picture: Uint8Array | undefined): BareEither<CoreError, Record<string, never>>;
};

export type PictureConnection = Pick<NoiseConnection, "isInitiator" | "handshakeHash">;

export interface PictureOptions {
  conn: PictureConnection;
  /** Our X-Wing key pair. The public half goes to the peer; the secret half opens what it sends us. */
  keyPair: XwingKeyPair;
  random: Random;
  /** `undefined`: the peer has no picture. */
  onPicture(picture: Uint8Array | undefined): void;
  /** Bytes we refuse: over the cap, not opened, not a JPEG, or a repeated or malformed key. Never handed on. */
  onIgnored?(bytes: Uint8Array): void;
}

/**
 * Sends and receives one profile picture per connection, sealed to the peer's key.
 * The channel does not decide who may see a picture: the caller sends only to peers it has proven and who share an album with it.
 * Only the latest picture is kept until the channel is open and the peer's key has arrived.
 * A peer without this protocol never opens it, which is harmless.
 */
export function openPicture(options: PictureOptions): PictureChannel {
  const { conn, keyPair, random } = options;
  let open = false;
  let closed = false;
  /** The first well-formed key the peer sent. Later keys are ignored. */
  let peerKey: Uint8Array | undefined;
  let opens = 0;
  /** Set once `send` has been called; holds the latest picture (or `undefined` for none). */
  let pending: LatestPicture | undefined;

  function ignore(bytes: Uint8Array): void {
    options.onIgnored?.(bytes);
  }

  /** Undefined when the peer's key is malformed: @noble may throw for it. */
  function seal(key: Uint8Array, latest: LatestPicture): Uint8Array | undefined {
    try {
      const sealed = xwingSeal(key, {
        plain: latest.picture ?? NO_PICTURE,
        associatedData: associatedData(conn, { sender: "us" }),
        random,
      });
      return Either.getRight(sealed);
    } catch {
      return undefined;
    }
  }

  /** Sends the latest picture once the channel is open and the peer's key is known. A peer with a malformed key gets none. */
  function sendPending(): void {
    const ready = open && !closed;
    if (!ready || !pending) return;
    if (!peerKey) return;
    const sealed = seal(peerKey, pending);
    if (sealed) pictureMessage.send(sealed);
  }

  /** Opens a sealed message to our key. Undefined on any failure, including a throw from the KEM. */
  function openSealed(sealed: Uint8Array): Uint8Array | undefined {
    try {
      const opened = xwingOpen(keyPair.secretKey, {
        sealed,
        associatedData: associatedData(conn, { sender: "peer" }),
      });
      return Either.getRight(opened);
    } catch {
      return undefined;
    }
  }

  function onKey(bytes?: Uint8Array): void {
    if (!bytes) return;
    if (peerKey || bytes.length !== XWING_PUBLIC_KEY_BYTES) return ignore(bytes);
    peerKey = new Uint8Array(bytes);
    sendPending();
  }

  function onSealed(sealed?: Uint8Array): void {
    const bytes = sealed ?? NO_PICTURE;
    if (bytes.length === 0 || bytes.length > MAX_SEALED_BYTES) return ignore(bytes);
    if (opens >= MAX_OPENS_PER_CONNECTION) return ignore(bytes);
    opens += 1;
    const plain = openSealed(bytes);
    if (!plain) return ignore(bytes);
    if (plain.length === 0) return options.onPicture(undefined);
    if (isPictureBytes(plain)) return options.onPicture(plain);
    ignore(plain);
  }

  const channel = Protomux.from(conn).createChannel({
    protocol: PICTURE_PROTOCOL,
    unique: true,
    onopen() {
      open = true;
      keyMessage.send(keyPair.publicKey);
      sendPending();
    },
    onclose() {
      closed = true;
    },
  });
  // Already open on this connection.
  if (!channel) return { send: () => ok({}) };

  const keyMessage = channel.addMessage({ encoding: c.buffer, onmessage: onKey });
  const pictureMessage = channel.addMessage({ encoding: c.buffer, onmessage: onSealed });
  channel.open();

  return {
    send(picture) {
      if (closed) return ok({});
      if (picture !== undefined && !isPictureBytes(picture)) {
        return err(PICTURE_NOT_JPEG, "picture is not a JPEG within the size cap");
      }
      pending = { picture };
      sendPending();
      return ok({});
    },
  };
}
