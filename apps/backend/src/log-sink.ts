import type { LogCollector } from "./log-collector";
import { formatP2pEvent, type P2pLogSink } from "./p2p-log";

/** Events that say something did not work. */
const FAILED = /^error$|\.(error|ban|timeout|giveup)$/;

/** Sends each event to the log collector, with its trace as a field too, and a failure as a warning. The text still holds `trace=`. */
export function collectorSink(collector: Pick<LogCollector, "print">): P2pLogSink {
  return (event) => {
    const trace = event.fields.trace;
    collector.print({
      message: formatP2pEvent(event),
      trace: typeof trace === "string" ? trace : undefined,
      level: FAILED.test(event.event) ? "warn" : "info",
    });
  };
}
