import { sentenceFor } from "./connect-why.ts";

/**
 * Structured p2p boundary events (#200). One line per event, greppable from
 * `/__logs` or backend.log, so a field bug can be diagnosed from logs alone:
 *
 *   [p2p] connect.error peer=ab12cd34 ms=5012 why=no-answer mine=fixed theirs=unknown err="Peer not found" | The other phone did not answer. Justus may not be open there.
 *
 * Format: `[p2p] <event> key=value ...`, then ` | <sentence>` for events that have a plain-words
 * sentence ({@link sentenceFor}). Keys, topics and folder ids are cut to their first 8 hex chars
 * ({@link short}); `conn` is a per-store, monotonic connection id that joins `conn.*`,
 * `identity.learned` and presence lines. Lookup lines leave out this phone.
 *
 * `trace` is a 6-hex-char id that links the lines of one try to reach one phone: `lookup.peer`,
 * the `connect.*` lines of its dial, and the `conn.*` and `identity.learned` lines of the
 * connection it opened. Each later try has its own, also a second dial while the first is under way.
 * The app's log entries hold it as a field too.
 * Ids are random per app start, not counted, so kept logs span restarts. A trace is local to this
 * phone: it is never sent to another phone.
 *
 * Events:
 *   conn.open conn noise initiator trace  swarm connection established
 *   conn.close conn noise ms trace        swarm connection ended
 *   conn.error conn noise err trace       socket error (connection stays tracked until close)
 *   identity.learned conn identity new trace    peer told us its identity drive (conn -> identity)
 *   topic.join topic served table firewalled bootstrapped conns   first join of a swarm topic, with the DHT state then
 *   connect.attempt peer trace            swarm dialled a peer
 *   connect.error peer ms why mine theirs err trace   a dial failed; why is a ConnectWhy code, mine and theirs are router kinds
 *   connect.open peer ms trace            a dial succeeded
 *   connect.close peer ms trace           a dial ended without an error
 *   connect.ban peer err trace            swarm gave up on a peer
 *   network.suspend table firewalled bootstrapped conns   the app paused its network, with the DHT state then
 *   network.resume table firewalled bootstrapped conns    the app is using the network again, with the DHT state then
 *   lookup.peer topic peer trace          a lookup returned a peer (never this phone)
 *   lookup.done kind topic peers closest ms   a lookup or announce finished
 *   lookup.error kind topic err           a lookup or announce failed
 *   topic.upgrade topic                   client-only topic now also announced
 *   topic.leave topic                     topic released
 *   topic.flushed topic ms                DHT announce/lookup round finished
 *   rediscover.attempt drive topic n      re-ran a lookup because the drive has no peer
 *   rediscover.giveup drive topic         backoff exhausted; Hyperswarm's 10-minute refresh remains
 *   drive.open.start drive                remote drive open begun
 *   drive.open.ready drive ms peers       remote drive ready
 *   drive.open.timeout drive ms err       remote drive never became ready
 *   drive.change drive length folder      drive index appended/truncated (replication or local)
 *   swarmkey.learned member swarmkey      member's noise key read from /device.json
 *   swarmkey.changed member from to       the member's noise key differs from the cached one
 *   requests.found folder count peers     request inbox read N requests off peers' outboxes
 *   requests.sealed.dropped identity reason   a sealed ask was not opened for this album
 *   presence.change swarmkey member state conns   a member's reachability flipped (up/down)
 *   error where err ...                   a network/drive operation failed (formerly swallowed)
 *
 * Tests inject {@link P2pLogSink} via `deps.log` to assert on events.
 */
export type P2pFields = Record<string, string | number | boolean | undefined>;
export type P2pEvent = { event: string; fields: P2pFields };
export type P2pLogSink = (e: P2pEvent) => void;
export type P2pLog = (event: string, fields?: P2pFields) => void;

/** First 8 hex chars of a key, enough to correlate lines without noise. */
export function short(key: Uint8Array | string | undefined | null): string | undefined {
  if (!key) return undefined;
  const s = typeof key === "string" ? key : Buffer.from(key).toString("hex");
  return s.slice(0, 8);
}

export function formatP2pEvent({ event, fields }: P2pEvent): string {
  const parts = [`[p2p] ${event}`];
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    const text = String(v);
    parts.push(`${k}=${/[\s"=]/.test(text) ? JSON.stringify(text) : text}`);
  }
  const line = parts.join(" ");
  const sentence = sentenceFor(event, fields);
  return sentence === undefined ? line : `${line} | ${sentence}`;
}

/** Default sink: a console line, which the log collector captures. */
export const consoleSink: P2pLogSink = (e) => {
  console.log(formatP2pEvent(e));
};

export function createP2pLog(sink: P2pLogSink = consoleSink): P2pLog {
  return (event, fields = {}) => {
    try {
      sink({ event, fields });
    } catch {
      // Logging must never break a p2p operation.
    }
  };
}

/**
 * Why something failed, for the log. The text of a file or drive error can hold a path, a file
 * name or the drive's keys; its code does not.
 */
export function errCode(thrown: unknown): string {
  const code = thrown instanceof Error && "code" in thrown ? thrown.code : undefined;
  return typeof code === "string" ? code : errText(thrown);
}

export function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
