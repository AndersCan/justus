/** How often to look whether phones still send. */
const LOOK_MS = 1_000;

/** Connected phones that send nothing for this long will not send the rest either. */
const SILENT_MS = 30_000;

/** Less than this from one phone is no data: a connection without any brings about 360 bytes in 30 s. */
const DATA_BYTES = 1_024;

interface Peer {
  stream: { rawBytesRead?: number; rawStream?: { bytesReceived?: number } };
}

/** The part of a Hypercore that tells who is connected. */
interface PeeredCore {
  peers?: Peer[];
}

/** All bytes that came over a phone's connection. The raw stream also counts the part of a message that is not whole yet. */
function bytesFrom({ stream }: Peer): number {
  return stream.rawStream?.bytesReceived ?? stream.rawBytesRead ?? 0;
}

/** What each phone had sent, by its connection. */
function countEach(peers: Peer[]): Map<Peer["stream"], number> {
  return new Map(peers.map((peer) => [peer.stream, bytesFrom(peer)]));
}

interface Silence {
  /** Resolves once no phone that has this core is connected, or none has sent anything for long. */
  comes: Promise<undefined>;
  stop(): void;
}

export function untilSilent(core: PeeredCore): Silence {
  let counts = countEach(core.peers ?? []);
  let lastData = Date.now();
  let timer: ReturnType<typeof setInterval> | undefined;

  function isSilent(): boolean {
    const peers = core.peers ?? [];
    if (peers.length === 0) return true;
    const isSending = peers.some((peer) => {
      const before = counts.get(peer.stream);
      if (before === undefined) counts.set(peer.stream, bytesFrom(peer));
      return before !== undefined && bytesFrom(peer) - before >= DATA_BYTES;
    });
    if (isSending) {
      counts = countEach(peers);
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
