import type { Pacer } from "./pacer.ts";
import { isSized } from "./is-sized.ts";

/** Something a connection's bytes pass through: the secret stream's `write` and `push`. */
export interface PacedConnection {
  destroyed?: boolean;
  write(data: unknown, ...rest: unknown[]): boolean;
  push(chunk: unknown, ...rest: unknown[]): boolean;
}

export interface PaceOptions {
  out: Pacer;
  in: Pacer;
}

function bytesOf(data: unknown): number {
  if (data === null || data === undefined) return 0;
  if (typeof data === "string") return Buffer.byteLength(data);
  return isSized(data) ? data.byteLength : 0;
}

/**
 * Wraps one connection so its outgoing writes and incoming chunks wait for the shared
 * pacers, in order. What waits when the connection closes is dropped, as a cut link would.
 */
export function paceConnection(conn: PacedConnection, options: PaceOptions): void {
  const write = conn.write.bind(conn);
  const push = conn.push.bind(conn);
  conn.write = (data, ...rest) => {
    options.out.send({
      bytes: bytesOf(data),
      deliver: () => {
        if (!conn.destroyed) write(data, ...rest);
      },
    });
    return true;
  };
  conn.push = (chunk, ...rest) => {
    options.in.send({
      bytes: bytesOf(chunk),
      deliver: () => {
        if (!conn.destroyed) push(chunk, ...rest);
      },
    });
    return true;
  };
}
