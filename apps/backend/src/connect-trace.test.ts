import { describe, expect, it } from "vite-plus/test";
import { createConnectTraces } from "./connect-trace.ts";

function deps() {
  let count = 0;
  return {
    log: () => {},
    newTrace: () => {
      count += 1;
      return `trace-${count}`;
    },
  };
}

describe("createConnectTraces", () => {
  it("makes a new try for a phone with no current try", () => {
    const traces = createConnectTraces(deps());
    expect(traces.ofPeer("a")).toEqual({
      trace: "trace-1",
      name: "connect.try",
      log: expect.any(Function),
    });
  });

  it("gives back the current try of a phone", () => {
    const traces = createConnectTraces(deps());
    const first = traces.ofPeer("a");
    expect(traces.ofPeer("a")).toBe(first);
  });

  it("makes a new try for a phone after its try ends", () => {
    const traces = createConnectTraces(deps());
    const first = traces.ofPeer("a");
    traces.endTry("a", first);
    const second = traces.ofPeer("a");
    expect(second).not.toBe(first);
    expect(traces.ofPeer("a")).toBe(second);
  });

  it("never gives two phones the same trace", () => {
    const traces = createConnectTraces(deps());
    expect(traces.ofPeer("a").trace).not.toBe(traces.ofPeer("b").trace);
  });

  it("makes a new try for a dial when no try is current", () => {
    const traces = createConnectTraces(deps());
    const dialed = traces.dialStarted("a");
    expect(dialed.name).toBe("connect.try");
    expect(traces.ofPeer("a")).toBe(dialed);
  });

  it("gives a dial the try the phone was only found with", () => {
    const traces = createConnectTraces(deps());
    const found = traces.ofPeer("a");
    expect(traces.dialStarted("a")).toBe(found);
  });

  it("makes a new try for a second dial while the first try has a dial", () => {
    const traces = createConnectTraces(deps());
    const first = traces.dialStarted("a");
    const second = traces.dialStarted("a");
    expect(second).not.toBe(first);
    expect(traces.ofPeer("a")).toBe(second);
  });

  it("keeps the second dial's try current when the first dial's try ends", () => {
    const traces = createConnectTraces(deps());
    const first = traces.dialStarted("a");
    const second = traces.dialStarted("a");
    traces.endTry("a", first);
    expect(traces.ofPeer("a")).toBe(second);
  });

  it("gives a connection the phone's current try", () => {
    const traces = createConnectTraces(deps());
    const current = traces.ofPeer("a");
    traces.connOpened(1, { key: "a" });
    expect(traces.ofConn(1)).toBe(current);
  });

  it("gives an incoming connection with no dial a try, which becomes the phone's current one", () => {
    const traces = createConnectTraces(deps());
    traces.connOpened(1, { key: "a" });
    const work = traces.ofConn(1);
    expect(work).toEqual(expect.objectContaining({ name: "connect.try" }));
    expect(traces.ofPeer("a")).toBe(work);
  });

  it("gives a connection without a phone key no try", () => {
    const traces = createConnectTraces(deps());
    traces.connOpened(1, { key: undefined });
    expect(traces.ofConn(1)).toBeUndefined();
  });

  it("keeps the try a connection opened with after that try ends", () => {
    const traces = createConnectTraces(deps());
    const work = traces.ofPeer("a");
    traces.connOpened(1, { key: "a" });
    traces.endTry("a", work);
    expect(traces.ofConn(1)).toBe(work);
  });

  it("gives undefined for a connection after it closes", () => {
    const traces = createConnectTraces(deps());
    traces.connOpened(1, { key: "a" });
    traces.connClosed(1);
    expect(traces.ofConn(1)).toBeUndefined();
  });

  it("forgets the phone's try when the connection that holds it closes", () => {
    const traces = createConnectTraces(deps());
    traces.connOpened(1, { key: "a" });
    const work = traces.ofConn(1);
    traces.connClosed(1);
    const next = traces.ofPeer("a");
    expect(next).not.toBe(work);
  });

  it("keeps a newer try of the same phone when an older connection closes", () => {
    const traces = createConnectTraces(deps());
    const older = traces.ofPeer("a");
    traces.connOpened(1, { key: "a" });
    traces.endTry("a", older);
    const newer = traces.ofPeer("a");
    traces.connClosed(1);
    expect(traces.ofPeer("a")).toBe(newer);
  });

  it("has no try for a connection it never saw", () => {
    const traces = createConnectTraces(deps());
    expect(traces.ofConn(42)).toBeUndefined();
  });

  it("keeps the current try of a phone when its second dial's connection and first dial try end", () => {
    const traces = createConnectTraces(deps());
    const first = traces.dialStarted("a");
    const second = traces.dialStarted("a");
    traces.connOpened(1, { key: "a" });
    expect(traces.ofConn(1)).toBe(second);
    traces.endTry("a", first);
    expect(traces.ofPeer("a")).toBe(second);
  });
});
