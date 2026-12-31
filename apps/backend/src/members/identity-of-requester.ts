/**
 * The identity a requester's drive proves. A drive already in use stays open: only one this opens is let go again.
 * Ports only (ADR 0002): photo-store passes in the held drive, how to open one, and how to release one.
 */
export interface IdentityOfRequesterPorts<D> {
  /** The drive already open for this requester, if any. */
  held: D | undefined;
  /** Opens the requester's drive; a failure reads as no drive. */
  open: () => Promise<D | undefined>;
  identityOfDrive: (drive: D) => Promise<string | undefined>;
  release: (drive: D) => Promise<void>;
}

export async function identityOfRequester<D>(
  ports: IdentityOfRequesterPorts<D>,
): Promise<string | undefined> {
  const { held, open, identityOfDrive, release } = ports;
  const drive = held ?? (await open().catch(() => undefined));
  if (!drive) return undefined;
  try {
    return await identityOfDrive(drive);
  } finally {
    if (!held) await release(drive).catch(() => {});
  }
}
