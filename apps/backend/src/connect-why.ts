/**
 * Why a connection between two phones failed, in words the log can show. Pure: no adapter imports.
 */
export type RouterKind = "open" | "fixed" | "changing" | "unknown";

/** The outcome of a dial, written as `why=` on connect.error. */
export type ConnectWhy =
  | "no-answer"
  | "must-wait"
  | "no-direct-link"
  | "both-routers-changing"
  | "stopped-early"
  | "other";

/** Firewall type as Hyperswarm reports it: 1 open, 2 fixed, 3 changing. */
export function routerKind(firewall: number): RouterKind {
  if (firewall === 1) return "open";
  if (firewall === 2) return "fixed";
  if (firewall === 3) return "changing";
  return "unknown";
}

export interface OwnRouterInput {
  firewalled?: boolean;
  host?: string | undefined;
  randomized?: boolean;
}

/** The router this phone sits behind, from the DHT's own view of itself. */
export function ownRouter(dht: OwnRouterInput): RouterKind {
  if (dht.firewalled === false) return "open";
  if (!dht.host) return "unknown";
  if (dht.randomized) return "changing";
  return "fixed";
}

export interface MustWaitInput {
  _randomPunches?: number;
  _randomPunchLimit?: number;
  _lastRandomPunch?: number;
  _randomPunchInterval?: number;
}

export interface MustWaitOptions {
  now: number;
}

/** True when the DHT has used up its random punches, or the last one was too recent. A missing number makes its half false. */
export function mustWait(dht: MustWaitInput, options: MustWaitOptions): boolean {
  const { now } = options;
  const punchesUsedUp =
    dht._randomPunches !== undefined &&
    dht._randomPunchLimit !== undefined &&
    dht._randomPunches >= dht._randomPunchLimit;
  const tooSoon =
    dht._lastRandomPunch !== undefined &&
    dht._randomPunchInterval !== undefined &&
    now - dht._lastRandomPunch < dht._randomPunchInterval;
  return punchesUsedUp || tooSoon;
}

export interface WhyFailedInput {
  code: string | undefined;
  reached: boolean;
  mine: RouterKind;
  theirs: RouterKind;
  wait: boolean;
}

/** Names why a dial failed, from its error code and the router types the hole-punch hook saw. */
export function whyFailed(input: WhyFailedInput): ConnectWhy {
  const { code, reached, mine, theirs, wait } = input;
  if (code === "PEER_NOT_FOUND" || code === "PEER_CONNECTION_FAILED") return "no-answer";
  if (code === "HOLEPUNCH_DOUBLE_RANDOMIZED_NATS") return "both-routers-changing";
  if (code !== "HOLEPUNCH_ABORTED") return "other";
  if (reached) {
    const someRouterChanging = mine === "changing" || theirs === "changing";
    const slowedByWait = someRouterChanging && wait;
    return slowedByWait ? "must-wait" : "no-direct-link";
  }
  return mine === "changing" ? "both-routers-changing" : "stopped-early";
}

const WHY_SENTENCES = new Map<unknown, string>([
  ["no-answer", "The other phone did not answer. Justus may not be open there."],
  [
    "must-wait",
    "Found the other phone, but one of the two networks makes it hard to connect. Justus must wait before it tries again.",
  ],
  [
    "no-direct-link",
    "Found the other phone and tried to open a direct link, but nothing got through.",
  ],
  [
    "both-routers-changing",
    "Found the other phone, but the two networks probably block a direct link between them.",
  ],
  [
    "stopped-early",
    "Found the other phone, but the try stopped before a direct link could be opened. The reason is not known.",
  ],
]);
const OTHER_SENTENCE = "Could not connect to the other phone.";

/** A plain-words line for a log event, or undefined when the event needs none. */
export function sentenceFor(
  event: string,
  fields: Readonly<Record<string, unknown>>,
): string | undefined {
  switch (event) {
    case "lookup.peer":
      return "Found another phone.";
    case "connect.attempt":
      return "Trying to reach the other phone.";
    case "connect.open":
    case "conn.open":
      return "Connected to the other phone.";
    case "conn.close":
      return "No longer connected to the other phone.";
    case "connect.close":
      return "Stopped trying before it finished, for example because Justus left the screen.";
    case "connect.ban":
      return "Will not try this phone again for now.";
    case "connect.error":
      return WHY_SENTENCES.get(fields.why) ?? OTHER_SENTENCE;
    case "network.suspend":
      return "Justus paused its network. It cannot send or receive until it is opened again.";
    case "network.resume":
      return "Justus is using the network again.";
    default:
      return undefined;
  }
}
