import { describe, expect, test } from "vite-plus/test";
import {
  type ConnectWhy,
  mustWait,
  ownRouter,
  routerKind,
  sentenceFor,
  whyFailed,
  type WhyFailedInput,
} from "./connect-why";

const base: WhyFailedInput = {
  code: "HOLEPUNCH_ABORTED",
  reached: true,
  mine: "open",
  theirs: "open",
  wait: false,
};

describe("routerKind", () => {
  test("maps Hyperswarm firewall numbers, anything else is unknown", () => {
    expect(routerKind(1)).toBe("open");
    expect(routerKind(2)).toBe("fixed");
    expect(routerKind(3)).toBe("changing");
    expect(routerKind(0)).toBe("unknown");
    expect(routerKind(4)).toBe("unknown");
  });
});

describe("ownRouter", () => {
  test("open when the DHT says it is not firewalled, whatever the host", () => {
    expect(ownRouter({ firewalled: false })).toBe("open");
    expect(ownRouter({ firewalled: false, host: undefined, randomized: true })).toBe("open");
  });

  test("unknown without a host", () => {
    expect(ownRouter({})).toBe("unknown");
    expect(ownRouter({ firewalled: true })).toBe("unknown");
    expect(ownRouter({ firewalled: true, host: undefined, randomized: true })).toBe("unknown");
  });

  test("changing when the host is randomized", () => {
    expect(ownRouter({ firewalled: true, host: "203.0.113.7", randomized: true })).toBe("changing");
  });

  test("fixed when the host is known and not randomized", () => {
    expect(ownRouter({ firewalled: true, host: "203.0.113.7", randomized: false })).toBe("fixed");
    expect(ownRouter({ host: "203.0.113.7" })).toBe("fixed");
  });
});

describe("mustWait", () => {
  test("true once the random punches are used up", () => {
    expect(mustWait({ _randomPunches: 3, _randomPunchLimit: 3 }, { now: 0 })).toBe(true);
    expect(mustWait({ _randomPunches: 4, _randomPunchLimit: 3 }, { now: 0 })).toBe(true);
  });

  test("true when the last random punch was too recent", () => {
    expect(
      mustWait(
        {
          _lastRandomPunch: 1000,
          _randomPunchInterval: 5000,
          _randomPunches: 0,
          _randomPunchLimit: 3,
        },
        { now: 3000 },
      ),
    ).toBe(true);
  });

  test("false once the interval has passed and punches remain", () => {
    expect(
      mustWait(
        {
          _lastRandomPunch: 1000,
          _randomPunchInterval: 5000,
          _randomPunches: 0,
          _randomPunchLimit: 3,
        },
        { now: 7000 },
      ),
    ).toBe(false);
  });

  test("false when a field it needs is missing", () => {
    expect(mustWait({}, { now: 0 })).toBe(false);
    expect(mustWait({ _randomPunches: 3 }, { now: 0 })).toBe(false);
    expect(mustWait({ _lastRandomPunch: 1000 }, { now: 1001 })).toBe(false);
  });
});

describe("whyFailed", () => {
  test("no-answer when the peer was not found or the connection failed", () => {
    expect(whyFailed({ ...base, code: "PEER_NOT_FOUND", reached: false })).toBe("no-answer");
    expect(whyFailed({ ...base, code: "PEER_CONNECTION_FAILED", reached: false })).toBe(
      "no-answer",
    );
  });

  test("both-routers-changing when the network library itself says so", () => {
    expect(whyFailed({ ...base, code: "HOLEPUNCH_DOUBLE_RANDOMIZED_NATS" })).toBe(
      "both-routers-changing",
    );
  });

  test("other for any code that is not a hole-punch abort or a no-answer", () => {
    expect(whyFailed({ ...base, code: "ECONNRESET" })).toBe("other");
    expect(whyFailed({ ...base, code: undefined })).toBe("other");
  });

  test("must-wait when the hook saw a changing router and the DHT must wait", () => {
    expect(whyFailed({ ...base, mine: "changing", theirs: "open", wait: true })).toBe("must-wait");
  });

  test("must-wait when only the other router is changing", () => {
    expect(whyFailed({ ...base, mine: "open", theirs: "changing", wait: true })).toBe("must-wait");
  });

  test("no-direct-link when a router is changing but the DHT need not wait", () => {
    expect(whyFailed({ ...base, mine: "changing", theirs: "open", wait: false })).toBe(
      "no-direct-link",
    );
  });

  test("no-direct-link when nothing is changing, even though the DHT must wait", () => {
    expect(whyFailed({ ...base, mine: "open", theirs: "fixed", wait: true })).toBe(
      "no-direct-link",
    );
  });

  test("both-routers-changing when the hook never ran and this phone's router changes", () => {
    expect(whyFailed({ ...base, reached: false, mine: "changing", theirs: "unknown" })).toBe(
      "both-routers-changing",
    );
  });

  test("stopped-early when the hook never ran and this phone's router does not change", () => {
    expect(whyFailed({ ...base, reached: false, mine: "fixed", theirs: "unknown" })).toBe(
      "stopped-early",
    );
  });
});

describe("sentenceFor", () => {
  const codes: ConnectWhy[] = [
    "no-answer",
    "must-wait",
    "no-direct-link",
    "both-routers-changing",
    "stopped-early",
    "other",
  ];

  test("every connect.error code has its own sentence", () => {
    const sentences = codes.map((why) => sentenceFor("connect.error", { why }));
    for (const sentence of sentences) expect(sentence).toEqual(expect.any(String));
    expect(new Set(sentences).size).toBe(codes.length);
  });

  test("the must-wait sentence says to wait without a number", () => {
    expect(sentenceFor("connect.error", { why: "must-wait" })).toMatch(/must wait before/);
    expect(sentenceFor("connect.error", { why: "must-wait" })).not.toMatch(/\d/);
  });

  test("a connect.error without a known code gets the generic sentence", () => {
    const generic = sentenceFor("connect.error", { why: "other" });
    expect(sentenceFor("connect.error", {})).toBe(generic);
    expect(sentenceFor("connect.error", { why: "made-up" })).toBe(generic);
  });

  test("every connect.* and network.* event has a sentence", () => {
    const events = [
      "connect.attempt",
      "connect.open",
      "connect.close",
      "connect.ban",
      "network.suspend",
      "network.resume",
    ];
    for (const event of events) {
      expect(sentenceFor(event, {})).toEqual(expect.any(String));
    }
  });

  test("conn.open has the same sentence as connect.open", () => {
    expect(sentenceFor("conn.open", {})).toEqual(expect.any(String));
    expect(sentenceFor("conn.open", {})).toBe(sentenceFor("connect.open", {}));
  });

  test("conn.close has a sentence that differs from conn.open", () => {
    const close = sentenceFor("conn.close", {});
    expect(close).toEqual(expect.any(String));
    expect(close).not.toBe("");
    expect(close).not.toBe(sentenceFor("conn.open", {}));
  });

  test("another event has no sentence", () => {
    expect(sentenceFor("lookup.done", {})).toBeUndefined();
    expect(sentenceFor("conn.error", {})).toBeUndefined();
  });
});
