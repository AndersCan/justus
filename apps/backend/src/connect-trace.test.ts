import { describe, expect, it } from "vite-plus/test";
import { createConnectTraces } from "./connect-trace.ts";

function counting() {
  let count = 0;
  return () => {
    count += 1;
    return `trace-${count}`;
  };
}

describe("createConnectTraces", () => {
  it("keeps the same trace for a phone until its try ends", () => {
    const traces = createConnectTraces(counting());
    const first = traces.ofPeer("a");
    expect(traces.ofPeer("a")).toBe(first);
    traces.endTry("a");
    const second = traces.ofPeer("a");
    expect(second).not.toBe(first);
    expect(traces.ofPeer("a")).toBe(second);
  });

  it("never gives two phones the same trace", () => {
    const traces = createConnectTraces(counting());
    expect(traces.ofPeer("a")).not.toBe(traces.ofPeer("b"));
  });

  it("gives a connection the phone's current trace", () => {
    const traces = createConnectTraces(counting());
    const current = traces.ofPeer("a");
    traces.connOpened(1, "a");
    expect(traces.ofConn(1)).toBe(current);
  });

  it("gives an incoming connection with no dial a trace", () => {
    const traces = createConnectTraces(counting());
    traces.connOpened(1, "a");
    const trace = traces.ofConn(1);
    expect(trace).toEqual(expect.any(String));
    expect(traces.ofPeer("a")).toBe(trace);
  });

  it("gives a connection without a phone key no trace", () => {
    const traces = createConnectTraces(counting());
    traces.connOpened(1, undefined);
    expect(traces.ofConn(1)).toBeUndefined();
  });

  it("forgets the connection and the phone's trace when the connection closes", () => {
    const traces = createConnectTraces(counting());
    traces.connOpened(1, "a");
    const trace = traces.ofConn(1);
    traces.connClosed(1, "a");
    expect(traces.ofConn(1)).toBeUndefined();
    const next = traces.ofPeer("a");
    expect(next).toEqual(expect.any(String));
    expect(next).not.toBe(trace);
  });

  it("keeps a newer trace of the same phone when an older connection closes", () => {
    const traces = createConnectTraces(counting());
    traces.connOpened(1, "a");
    traces.endTry("a");
    const newer = traces.ofPeer("a");
    traces.connClosed(1, "a");
    expect(traces.ofConn(1)).toBeUndefined();
    expect(traces.ofPeer("a")).toBe(newer);
  });

  it("has no trace for a connection it never saw", () => {
    const traces = createConnectTraces(counting());
    expect(traces.ofConn(42)).toBeUndefined();
  });
});
