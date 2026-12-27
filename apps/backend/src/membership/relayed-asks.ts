/**
 * The Admin's side of a helper: asks that came through it, and how they join
 * what the Admin reads off the asker's own drive. Pure, and in memory only: the
 * helper sends them again whenever the two meet.
 */
import type { AskText } from "./letters";
import { MAX_ASKS_PER_CODE } from "./helping";
import { type Asker, isTextJSON, MAX_ASKERS, parseRequestsFile } from "./records";

/** `helper` is the identity it came through. An ask without `sealedKey` is over, and stays so that it cannot come back. */
export type RelayedAsk = { ask: AskText; helper: string };

interface KeepListedOptions {
  helper: string;
  askers: readonly Asker[];
}

interface AskerOptions {
  identity: string;
}

interface EndMissingOptions extends AskerOptions {
  /** The outbox in this phone's copy of their drive. */
  outbox: string;
  /** The version of that copy, or an earlier one. */
  version: number;
}

interface MergeOptions {
  /** The outbox made of relayed asks. */
  relayed: string;
}

/** The asks with this one, when it is newer than the one from the same asker through the same code. */
export function takeRelayed(asks: readonly RelayedAsk[], taken: RelayedAsk): readonly RelayedAsk[] {
  const { from, code, askedAt } = taken.ask;
  function isSame(each: RelayedAsk): boolean {
    return each.ask.from === from && each.ask.code === code;
  }
  const before = asks.find(isSame);
  if (before !== undefined && askedAt <= before.ask.askedAt) return asks;
  const others = asks.filter((each) => !isSame(each));
  const isFull =
    others.length >= MAX_ASKERS ||
    others.filter(({ ask }) => ask.code === code).length >= MAX_ASKS_PER_CODE;
  return isFull ? asks : [...others, taken];
}

/** The asks without those `helper` brought and no longer keeps: they were taken back or answered. */
export function keepListed(
  asks: readonly RelayedAsk[],
  options: KeepListedOptions,
): readonly RelayedAsk[] {
  const { helper, askers } = options;
  const listed = new Set(askers.map(({ code, identity }) => `${identity}:${code}`));
  return asks.filter((each) => {
    return each.helper !== helper || listed.has(`${each.ask.from}:${each.ask.code}`);
  });
}

/** `/requests.json` as the asker's drive would have it, made of their relayed asks; undefined when they have none. */
export function relayedOutbox(
  asks: readonly RelayedAsk[],
  options: AskerOptions,
): string | undefined {
  const requests: Record<string, unknown> = {};
  for (const { ask } of asks) {
    const { from, code, askedAt, name, sealedKey } = ask;
    if (from !== options.identity || sealedKey === undefined) continue;
    requests[`invite:${code}`] = {
      sealedKey,
      requesterName: name,
      invite: code,
      requestedAt: askedAt,
    };
  }
  if (Object.keys(requests).length === 0) return undefined;
  return JSON.stringify({ version: 1, requests });
}

interface OutboxEntry {
  code: string | undefined;
  askedAt: number;
  isSealed: boolean;
}

function readEntry(raw: unknown): OutboxEntry {
  if (!isTextJSON(raw)) return { code: undefined, askedAt: 0, isSealed: false };
  const { invite, requestedAt, sealedKey } = raw;
  return {
    code: typeof invite === "string" ? invite.toLowerCase() : undefined,
    askedAt: typeof requestedAt === "number" ? requestedAt : 0,
    isSealed: typeof sealedKey === "string",
  };
}

/** One outbox of two: for each code the newest ask, whichever way it came. The same ask counts once, and the sealed copy of it. */
export function mergeOutboxes(own: string, options: MergeOptions): string {
  const { relayed } = options;
  const ownFile = parseRequestsFile(own);
  if (ownFile === undefined) return relayed;
  const requests: Record<string, unknown> = { ...ownFile.requests };
  for (const [key, raw] of Object.entries(parseRequestsFile(relayed)?.requests ?? {})) {
    const { code, askedAt } = readEntry(raw);
    const same = Object.entries(requests).filter(([, each]) => readEntry(each).code === code);
    const isKnown = same.some(([, each]) => {
      const entry = readEntry(each);
      return entry.askedAt > askedAt || (entry.askedAt === askedAt && entry.isSealed);
    });
    if (isKnown) continue;
    for (const [older] of same) delete requests[older];
    requests[key] = raw;
  }
  return JSON.stringify({ version: 1, requests });
}

/** The asks with those of `identity` over that their own drive no longer has. A helper that did not hear it yet would bring them back. A copy older than an ask cannot have it, so it ends nothing. */
export function endMissing(
  asks: readonly RelayedAsk[],
  options: EndMissingOptions,
): readonly RelayedAsk[] {
  const { identity, outbox, version } = options;
  const own = parseRequestsFile(outbox);
  if (own === undefined) return asks;
  const waiting = Object.values(own.requests).map(readEntry);
  return asks.map((each) => {
    const { from, code, askedAt, outboxVersion } = each.ask;
    const isWaiting = waiting.some((entry) => entry.code === code && entry.askedAt === askedAt);
    if (from !== identity || isWaiting || version < outboxVersion) return each;
    const { sealedKey: _over, ...ask } = each.ask;
    return { ...each, ask };
  });
}
