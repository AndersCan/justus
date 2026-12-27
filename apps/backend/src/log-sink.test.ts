import { describe, expect, it } from "vite-plus/test";
import { collectorSink } from "./log-sink.ts";
import { formatP2pEvent } from "./p2p-log.ts";

interface PrintedLine {
  message: string;
  trace?: string;
}

function setup() {
  const printed: PrintedLine[] = [];
  const collector = {
    print: (line: PrintedLine) => {
      printed.push({ message: line.message, trace: line.trace });
    },
  };
  return { printed, sink: collectorSink(collector) };
}

describe("collectorSink", () => {
  it("prints each event once, with its formatted message", () => {
    const { printed, sink } = setup();
    const event = { event: "dial.start", fields: { trace: "t1", peer: "a" } };
    sink(event);
    expect(printed).toEqual([{ message: formatP2pEvent(event), trace: "t1" }]);
  });

  it("keeps trace= in the printed message", () => {
    const { printed, sink } = setup();
    sink({ event: "x", fields: { trace: "t1" } });
    expect(printed[0].message).toBe("[p2p] x trace=t1");
  });

  it("passes a string trace field as trace", () => {
    const { printed, sink } = setup();
    sink({ event: "x", fields: { trace: "abc" } });
    expect(printed[0].trace).toBe("abc");
  });

  it("passes trace undefined when the trace field is absent", () => {
    const { printed, sink } = setup();
    sink({ event: "x", fields: { peer: "a" } });
    expect(printed).toHaveLength(1);
    expect(printed[0].trace).toBeUndefined();
  });

  it("passes trace undefined when the trace field is not a string", () => {
    const { printed, sink } = setup();
    sink({ event: "x", fields: { trace: 7 } });
    expect(printed).toHaveLength(1);
    expect(printed[0].trace).toBeUndefined();
  });
});
