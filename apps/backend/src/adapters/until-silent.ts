/** How often to look whether phones still send. */
const LOOK_MS = 1_000;

/** Connected phones that send nothing for this long will not send the rest either. */
const SILENT_MS = 30_000;

/** Less than this is no data: a connection without any sends a few bytes now and then to stay open. */
const DATA_BYTES = 1_024;

interface Peer {
  stream: { rawBytesRead?: number; rawStream?: { bytesReceived?: number } };
}

/** The part of a Hypercore that tells who is connected. */
interface PeeredCore {
  peers?: Peer[];
}

/** All bytes that came over the connections. The raw stream also counts the part of a message that is not whole yet. */
function bytesFrom(peers: Peer[]): number {
  let bytes = 0;
  for (const { stream } of peers)
    bytes += stream.rawStream?.bytesReceived ?? stream.rawBytesRead ?? 0;
  return bytes;
}

interface Silence {
  /** Resolves once no phone that has this core is connected, or none has sent anything for long. */
  comes: Promise<undefined>;
  stop(): void;
}

export function untilSilent(core: PeeredCore): Silence {
  let bytes = bytesFrom(core.peers ?? []);
  let lastData = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;

  function isSilent(): boolean {
    const peers = core.peers ?? [];
    if (peers.length === 0) return true;
    const now = bytesFrom(peers);
    // Fewer than before: a phone left, and the count starts again.
    if (now < bytes || now - bytes >= DATA_BYTES) {
      bytes = now;
      lastData = Date.now();
    }
    return Date.now() - lastData >= SILENT_MS;
  }

  const comes = new Promise<undefined>((resolve) => {
    timer = setInterval(() => {
      if (isSilent()) resolve(undefined);
    }, LOOK_MS);
  });
  return { comes, stop: () => clearInterval(timer) };
}
