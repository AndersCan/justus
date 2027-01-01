import { describe, expect, test } from "vite-plus/test";
import { followNetwork, type NetworkReason, type NetworkSource } from "./follow-network";

type NetworkEvent = "network-change" | "network-update";

function fakeNetwork(): {
  source: NetworkSource;
  emit(event: NetworkEvent): void;
  listenerCount(): number;
} {
  const listeners = new Set<{ event: NetworkEvent; listener: () => void }>();
  const source: NetworkSource = {
    on(event, listener) {
      listeners.add({ event, listener });
    },
    off(event, listener) {
      for (const entry of listeners) {
        if (entry.event === event && entry.listener === listener) listeners.delete(entry);
      }
    },
  };
  return {
    source,
    emit(event) {
      for (const entry of [...listeners]) {
        if (entry.event === event) entry.listener();
      }
    },
    listenerCount: () => listeners.size,
  };
}

function collect(network: NetworkSource): { reasons: NetworkReason[]; stop: () => void } {
  const reasons: NetworkReason[] = [];
  const stop = followNetwork(network, { onNews: (reason) => reasons.push(reason) });
  return { reasons, stop };
}

describe("followNetwork", () => {
  test("network-change calls changed whether online is false or true", () => {
    const network = fakeNetwork();
    const { reasons } = collect(network.source);
    network.source.online = false;
    network.emit("network-change");
    network.source.online = true;
    network.emit("network-change");
    expect(reasons).toEqual(["changed", "changed"]);
  });

  test("network-update after offline and online again calls back", () => {
    const network = fakeNetwork();
    network.source.online = false;
    const { reasons } = collect(network.source);
    network.source.online = true;
    network.emit("network-update");
    expect(reasons).toEqual(["back"]);
  });

  test("network-update while still online calls nothing", () => {
    const network = fakeNetwork();
    network.source.online = true;
    const { reasons } = collect(network.source);
    network.emit("network-update");
    expect(reasons).toEqual([]);
  });

  test("network-update that goes offline or stays offline calls nothing", () => {
    const network = fakeNetwork();
    network.source.online = true;
    const { reasons } = collect(network.source);
    network.source.online = false;
    network.emit("network-update");
    network.emit("network-update");
    expect(reasons).toEqual([]);
  });

  test("online not set counts as online, so an update after offline calls back", () => {
    const network = fakeNetwork();
    network.source.online = false;
    const { reasons } = collect(network.source);
    network.source.online = undefined;
    network.emit("network-update");
    expect(reasons).toEqual(["back"]);
  });

  test("online is read at the start and at each event", () => {
    const network = fakeNetwork();
    network.source.online = false;
    const { reasons } = collect(network.source);
    network.emit("network-change");
    network.source.online = true;
    network.emit("network-update");
    network.emit("network-update");
    expect(reasons).toEqual(["changed", "back"]);
  });

  test("a network-update right after a network-change calls nothing more unless the network came back", () => {
    const network = fakeNetwork();
    network.source.online = false;
    const { reasons } = collect(network.source);
    network.emit("network-change");
    network.emit("network-update");
    expect(reasons).toEqual(["changed"]);
    network.source.online = true;
    network.emit("network-update");
    expect(reasons).toEqual(["changed", "back"]);
  });

  test("after the returned function both listeners are removed and nothing is called", () => {
    const network = fakeNetwork();
    network.source.online = false;
    const { reasons, stop } = collect(network.source);
    stop();
    network.source.online = true;
    network.emit("network-change");
    network.emit("network-update");
    expect({ reasons, listeners: network.listenerCount() }).toEqual({ reasons: [], listeners: 0 });
  });
});
