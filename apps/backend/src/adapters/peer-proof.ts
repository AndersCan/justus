import c from "compact-encoding";
import Protomux from "protomux";
import type { IdentityProof, IdentitySignature, OpenResult } from "../ports/drive-store";

/** Protomux protocol on which each side proves that it holds its identity's secret key. */
export const PROOF_PROTOCOL = "justus/identity-proof/v1";

const PROOF_CONTEXT = "justus-connection-identity/v1";
const KEY_BYTES = 32;
const SIGNATURE_BYTES = 64;

/** The parts of a Noise connection a proof is bound to. */
export type NoiseConnection = {
  isInitiator: boolean;
  publicKey: Uint8Array;
  remotePublicKey: Uint8Array;
  handshakeHash: Uint8Array;
  destroy(): void;
};

export interface ProofHandlers {
  /** The drive key of this phone's identity, 64 hex. */
  ownIdentity: string;
  sign(message: Uint8Array): Promise<OpenResult<IdentitySignature>>;
  verify(proof: IdentityProof): boolean;
  /** Called once: the peer's proven identity, or undefined when the peer has no proof to give. */
  onSettled(identity: string | undefined): void;
  /** The peer sent a proof that does not hold. The connection is already closed. */
  onInvalid?(): void;
  onSignError?(error: Error): void;
}

function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

/** What one side signs. The handshake hash ties it to this connection; the role and the order of the two keys tie it to this side. */
export function proofMessage(conn: NoiseConnection, signer: "us" | "peer"): Uint8Array {
  const bySelf = signer === "us";
  const initiator = bySelf ? conn.isInitiator : !conn.isInitiator;
  return Buffer.concat([
    Buffer.from(PROOF_CONTEXT),
    Buffer.from([0, initiator ? 1 : 0]),
    conn.handshakeHash,
    bySelf ? conn.publicKey : conn.remotePublicKey,
    bySelf ? conn.remotePublicKey : conn.publicKey,
  ]);
}

/** Identity drive key, signing key and signature, back to back. */
function encodeProof(identity: string, signed: IdentitySignature): Uint8Array {
  return Buffer.concat(
    [identity, signed.publicKey, signed.signature].map((h) => Buffer.from(h, "hex")),
  );
}

/** The proven identity, or undefined when the proof does not hold for this connection. */
function provenIdentity(
  conn: NoiseConnection,
  proof: { bytes: Uint8Array; verify: ProofHandlers["verify"] },
): string | undefined {
  const { bytes, verify } = proof;
  if (bytes.length !== 2 * KEY_BYTES + SIGNATURE_BYTES) return undefined;
  const identityKey = toHex(bytes.subarray(0, KEY_BYTES));
  const holds = verify({
    identityKey,
    publicKey: toHex(bytes.subarray(KEY_BYTES, 2 * KEY_BYTES)),
    signature: toHex(bytes.subarray(2 * KEY_BYTES)),
    message: proofMessage(conn, "peer"),
  });
  return holds ? identityKey : undefined;
}

/**
 * Proves our identity on an open connection and checks the peer's proof.
 *
 * A peer that does not know this protocol refuses the channel, and one that cannot
 * sign closes it: both settle as undefined. A proof that does not hold closes the connection.
 */
export function provePeer(conn: NoiseConnection, handlers: ProofHandlers): void {
  let settled = false;
  const settle = (identity: string | undefined) => {
    if (settled) return;
    settled = true;
    handlers.onSettled(identity);
  };
  const channel = Protomux.from(conn).createChannel({
    protocol: PROOF_PROTOCOL,
    unique: true,
    onclose: () => settle(undefined),
  });
  // Already open on this connection.
  if (!channel) return;
  const message = channel.addMessage({
    encoding: c.buffer,
    onmessage: (bytes: Uint8Array | null) => {
      if (settled) return;
      const identity = provenIdentity(conn, {
        bytes: bytes ?? new Uint8Array(),
        verify: handlers.verify,
      });
      if (identity !== undefined) return settle(identity);
      settled = true;
      conn.destroy();
      handlers.onInvalid?.();
    },
  });
  channel.open();
  void handlers.sign(proofMessage(conn, "us")).then(([error, signed]) => {
    if (!error) return message.send(encodeProof(handlers.ownIdentity, signed));
    handlers.onSignError?.(error);
    channel.close();
  });
}
