import { describe, expect, it } from "vite-plus/test";
import { MAX_ASKS_PER_CODE } from "./helping";
import type { AskText } from "./letters";
import { MAX_ASKERS } from "./records";
import {
  endMissing,
  keepListed,
  mergeOutboxes,
  type RelayedAsk,
  relayedOutbox,
  takeRelayed,
} from "./relayed-asks";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const MAC = key(0xa1);
const ZOE = key(0xd1);
const CODE = key(0xc1);
const OTHER_CODE = key(0xc2);

function askOf(change: Partial<AskText> = {}): RelayedAsk {
  const ask: AskText = {
    v: 1,
    from: ZOE,
    to: key(1),
    code: CODE,
    askedAt: 5000,
    name: "Zoe",
    outboxVersion: 7,
    sealedKey: "0f",
    xwingKey: "1a",
  };
  return { ask: { ...ask, ...change }, helper: MAC };
}

interface EntryOptions {
  code?: string;
  sealedKey?: string;
}

function entry(requestedAt: number, options: EntryOptions = {}) {
  const { code = CODE, sealedKey = "0f" } = options;
  return { sealedKey, requesterName: "Zoe", invite: code, requestedAt };
}

function outbox(...entries: { invite: string }[]): string {
  const requests = Object.fromEntries(entries.map((each) => [`invite:${each.invite}`, each]));
  return JSON.stringify({ version: 1, requests });
}

describe("takeRelayed", () => {
  it("keeps the newest ask of each person and code", () => {
    const newer = askOf({ askedAt: 6000 });
    const other = askOf({ code: OTHER_CODE });
    const asks = [askOf(), newer, askOf(), other].reduce(takeRelayed, []);
    expect(asks).toEqual([newer, other]);
  });

  it("takes no more than the caps", () => {
    const people = Array.from({ length: MAX_ASKERS + 9 }, (_, position) => key(0x1000 + position));
    const oneCode = people.map((from) => askOf({ from })).reduce(takeRelayed, []);
    expect(oneCode).toHaveLength(MAX_ASKS_PER_CODE);
    const manyCodes = people.map((from) => askOf({ from, code: from })).reduce(takeRelayed, []);
    expect(manyCodes).toHaveLength(MAX_ASKERS);
  });
});

it("keepListed drops what that helper no longer keeps", () => {
  const other = { ...askOf({ from: key(2) }), helper: key(3) };
  const asks = [askOf(), askOf({ code: OTHER_CODE }), other];
  const askers = [{ code: CODE, identity: ZOE }];
  expect(keepListed(asks, { helper: MAC, askers })).toEqual([askOf(), other]);
});

describe("relayedOutbox", () => {
  it("reads as the asker's own outbox would", () => {
    const asks = [askOf(), askOf({ from: key(2) })];
    expect(relayedOutbox(asks, { identity: ZOE })).toEqual(outbox(entry(5000)));
  });

  it("is none without asks, and for an ask that is over", () => {
    expect(relayedOutbox([], { identity: ZOE })).toBeUndefined();
    expect(relayedOutbox([askOf({ sealedKey: undefined })], { identity: ZOE })).toBeUndefined();
  });
});

describe("mergeOutboxes", () => {
  it.each([
    { name: "the relayed ask is newer", own: entry(4000), relayed: entry(5000), wins: "relayed" },
    { name: "their own is newer", own: entry(6000), relayed: entry(5000), wins: "own" },
    { name: "both are the same ask", own: entry(5000), relayed: entry(5000), wins: "own" },
  ])("keeps one ask for each code: $name", ({ own, relayed, wins }) => {
    const mine = { ...own, from: "own" };
    const theirs = { ...relayed, from: "relayed" };
    const merged = mergeOutboxes(outbox(mine), { relayed: outbox(theirs) });
    expect(merged).toEqual(outbox(wins === "own" ? mine : theirs));
  });

  it("prefers the sealed copy of the same ask", () => {
    const { sealedKey: _sealed, ...placeholder } = entry(5000);
    const merged = mergeOutboxes(outbox(placeholder), { relayed: outbox(entry(5000)) });
    expect(merged).toEqual(outbox(entry(5000)));
  });

  it("keeps the asks of both for other codes, and what is no ask through a link", () => {
    const own = JSON.stringify({ version: 1, requests: { album: { shareKey: "x" } } });
    const merged = mergeOutboxes(own, { relayed: outbox(entry(5000)) });
    expect(JSON.parse(merged)).toEqual({
      version: 1,
      requests: { album: { shareKey: "x" }, [`invite:${CODE}`]: entry(5000) },
    });
  });

  it("is the relayed one when their own cannot be read", () => {
    expect(mergeOutboxes("not JSON", { relayed: outbox(entry(5000)) })).toEqual(
      outbox(entry(5000)),
    );
  });
});

describe("endMissing", () => {
  it("ends an ask the asker's own drive no longer has, so the helper cannot bring it back", () => {
    const other = askOf({ from: key(2) });
    const kept = askOf({ code: OTHER_CODE });
    const after = endMissing([askOf(), other, kept], {
      identity: ZOE,
      version: 7,
      outbox: outbox(entry(5000, { code: OTHER_CODE })),
    });
    expect(relayedOutbox(after, { identity: ZOE })).toEqual(
      outbox(entry(5000, { code: OTHER_CODE })),
    );
    expect(relayedOutbox(after, { identity: key(2) })).toEqual(outbox(entry(5000)));
    const again = takeRelayed(after, askOf());
    expect(relayedOutbox(again, { identity: ZOE })).not.toContain(CODE);
    const anew = takeRelayed(after, askOf({ askedAt: 6000 }));
    expect(relayedOutbox(anew, { identity: ZOE })).toContain(CODE);
  });

  it("ends nothing for an outbox that cannot be read", () => {
    const asks = [askOf()];
    expect(endMissing(asks, { identity: ZOE, version: 7, outbox: "not JSON" })).toBe(asks);
  });

  it("ends nothing for a copy older than the ask", () => {
    const after = endMissing([askOf()], { identity: ZOE, version: 6, outbox: outbox() });
    expect(after).toEqual([askOf()]);
  });

  it("keeps an ask while the outbox changes for another album", () => {
    const later = outbox(entry(5000), entry(8000, { code: OTHER_CODE }));
    const after = endMissing([askOf()], { identity: ZOE, version: 9, outbox: later });
    expect(after).toEqual([askOf()]);
  });

  it("ends an ask that a newer one through the same code took the place of", () => {
    const after = endMissing([askOf()], { identity: ZOE, version: 9, outbox: outbox(entry(4000)) });
    expect(relayedOutbox(after, { identity: ZOE })).toBeUndefined();
  });
});
