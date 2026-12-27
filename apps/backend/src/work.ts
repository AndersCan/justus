import type { P2pLog } from "./p2p-log.ts";

/** One piece of work, such as a try to reach a phone. Whoever does a part of it logs with `log`. */
export type Work = {
  /** Links the log lines of this work. Random, made on this phone, never sent to another phone. */
  trace: string;
  /** What the work is, such as `connect.try`. */
  name: string;
  /** The log, with this work's trace on each line. */
  log: P2pLog;
};

/** What starting a piece of work needs. */
export type WorkDeps = { log: P2pLog; newTrace: () => string };

/** Starts a piece of work with a trace of its own, which wins over a `trace` in a line's fields. */
export function startWork(name: string, deps: WorkDeps): Work {
  const trace = deps.newTrace();
  const log: P2pLog = (event, fields) => {
    deps.log(event, { ...fields, trace });
  };
  return { trace, name, log };
}
