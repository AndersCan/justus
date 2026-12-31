import { describe, expect, it } from "vite-plus/test";
import { paceConnection, type PacedConnection } from "./pace-connection.ts";
import { createPacer } from "./pacer.ts";

/** A rate so high that a chunk's delay is a timer tick, so the test can wait for it. */
const fastRate = 1e9;

function fakeConn() {
  const wrote: unknown[] = [];
  const pushed: unknown[] = [];
  const conn: PacedConnection = {
    destroyed: false,
    write(data) {
      wrote.push(data);
      return true;
    },
    push(chunk) {
      pushed.push(chunk);
      return true;
    },
  };
  return { conn, wrote, pushed };
}

function fastPacers() {
  return {
    out: createPacer({ kbitPerSecond: fastRate }),
    in: createPacer({ kbitPerSecond: fastRate }),
  };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

describe("paceConnection", () => {
  it("paces writes and pushes in their own directions, each in order", async () => {
    const { conn, wrote, pushed } = fakeConn();
    paceConnection(conn, fastPacers());
    conn.write("w1");
    conn.write("w2");
    conn.push("p1");
    expect({ wrote, pushed }).toEqual({ wrote: [], pushed: [] });
    await tick();
    expect({ wrote, pushed }).toEqual({ wrote: ["w1", "w2"], pushed: ["p1"] });
  });

  it("drops a write still waiting once the connection is destroyed, delivers received bytes", async () => {
    const { conn, wrote, pushed } = fakeConn();
    paceConnection(conn, fastPacers());
    conn.write("late");
    conn.push("received");
    conn.destroyed = true;
    await tick();
    expect({ wrote, pushed }).toEqual({ wrote: [], pushed: ["received"] });
  });

  it("sends a chunk with no byte length at once, even on a slow link", async () => {
    const { conn, pushed } = fakeConn();
    paceConnection(conn, { out: fastPacers().out, in: createPacer({ kbitPerSecond: 1 }) });
    conn.push({ notBytes: true });
    await tick();
    expect(pushed).toEqual([{ notBytes: true }]);
  });
});
