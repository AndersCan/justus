import type { Pacer } from "./pacer.ts";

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

/** Bytes of a string or a chunk with a byte length (Buffer, Uint8Array). A null end is 0. */
function bytesOf(data: unknown): number {
  if (typeof data === "string") return Buffer.byteLength(data);
  const hasByteLength = typeof data === "object" && data !== null && "byteLength" in data;
  return hasByteLength && typeof data.byteLength === "number" ? data.byteLength : 0;
}

/** Paces a connection's writes and pushes, in order. Pushes survive a close; a write after destroy is dropped. */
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
    options.in.send({ bytes: bytesOf(chunk), deliver: () => push(chunk, ...rest) });
    return true;
  };
}
