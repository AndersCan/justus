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

  it("drops what is still waiting once the connection is destroyed", async () => {
    const { conn, wrote, pushed } = fakeConn();
    paceConnection(conn, fastPacers());
    conn.write("late");
    conn.push("late-in");
    conn.destroyed = true;
    await tick();
    expect({ wrote, pushed }).toEqual({ wrote: [], pushed: [] });
  });
});
