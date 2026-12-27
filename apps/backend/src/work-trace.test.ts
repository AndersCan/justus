import { expect, it } from "vite-plus/test";
import { createConnectTraces } from "./connect-trace.ts";
import { createLogCollector } from "./log-collector.ts";
import { collectorSink } from "./log-sink.ts";
import { createP2pLog } from "./p2p-log.ts";

it("the kept lines of two tries to reach one phone can be told apart by their trace", () => {
  const shown: unknown[] = [];
  function show(line: unknown) {
    shown.push(line);
  }
  const targetConsole = { log: show, info: show, warn: show, error: show, debug: show };
  const collector = createLogCollector({ targetConsole });
  collector.start();
  let made = 0;
  const traces = createConnectTraces({
    log: createP2pLog(collectorSink(collector)),
    newTrace: () => {
      made += 1;
      return `trace-${made}`;
    },
  });

  traces.ofPeer("a").log("lookup.peer", { peer: "a" });
  const first = traces.dialStarted("a");
  first.log("connect.attempt", { peer: "a" });
  const second = traces.dialStarted("a");
  second.log("connect.attempt", { peer: "a" });
  first.log("connect.error", { peer: "a" });
  traces.endTry("a", first);
  second.log("connect.open", { peer: "a" });

  function eventsOf(trace: string) {
    const lines = collector.view().filter((entry) => entry.trace === trace);
    return lines.map((entry) => entry.message.split(" ")[1]);
  }
  expect(eventsOf(first.trace)).toEqual(["lookup.peer", "connect.attempt", "connect.error"]);
  expect(eventsOf(second.trace)).toEqual(["connect.attempt", "connect.open"]);
  expect(collector.entries()).toHaveLength(5);
  expect(shown).toHaveLength(5);
});
