import { createPacer, type PacerOptions } from "./pacer.ts";
import { paceConnection, type PacedConnection } from "./pace-connection.ts";

/** The pacing for one instance: `pace(conn)` paces each connection both ways, all sharing one rate per direction. */
export function createSlowLink(options: PacerOptions): (conn: PacedConnection) => void {
  const out = createPacer(options);
  const inbound = createPacer(options);
  return (conn) => paceConnection(conn, { out, in: inbound });
}
