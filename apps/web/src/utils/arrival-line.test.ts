import { describe, expect, it } from "vite-plus/test";
import type { DownloadSpeed } from "@justus/core";
import { arrivalLine, type ArrivalLine, type SpeedLead } from "./arrival-line";

const members = [
  { key: "a", name: "Ada" },
  { key: "b", name: "Ben" },
  { key: "c", name: "Cara" },
];
const ben = { key: "b", name: "Ben" };

function speed(over: Partial<DownloadSpeed> = {}): DownloadSpeed {
  return {
    folderId: "f1",
    bytesPerSecond: 32_000_000,
    from: ["a"],
    isLocal: false,
    isDone: false,
    ...over,
  };
}

function line(wait: object, over: Partial<DownloadSpeed> | undefined, albumId = "f1"): ArrivalLine {
  return arrivalLine(wait, {
    speed: over === undefined ? undefined : speed(over),
    albumId,
    members,
  });
}

const wait = { kind: "wait", wait: { coming: 12 } };
interface SpeedRowOptions {
  onWifi?: boolean;
  from?: string;
  megabytes?: string;
}

function speedRow(lead: SpeedLead, options: SpeedRowOptions = {}) {
  return {
    kind: "speed",
    lead,
    megabytes: "32",
    onWifi: false,
    from: "Ada",
    ...options,
  };
}

describe("arrivalLine", () => {
  it("shows the speed beside photos coming", () => {
    expect(line({ coming: 12 }, {})).toEqual(speedRow({ kind: "coming", count: 12 }));
  });
  it("shows Downloading when none are coming", () => {
    expect(line({}, {})).toEqual(speedRow({ kind: "downloading" }));
  });
  it("drops the waiting part for the speed while photos are coming", () => {
    const both = { coming: 12, waitsFor: { count: 1, phones: [ben] } };
    expect(line(both, {})).toEqual(speedRow({ kind: "coming", count: 12 }));
  });
  it("shows Downloading with a wait but none coming", () => {
    const waits = { waitsFor: { count: 1, phones: [ben] } };
    expect(line(waits, {})).toEqual(speedRow({ kind: "downloading" }));
  });
  it("shows Downloaded when finished with nothing coming or waiting", () => {
    expect(line({}, { isDone: true })).toEqual(speedRow({ kind: "downloaded" }));
  });
  it("keeps today's row when finished with something coming", () => {
    expect(line({ coming: 12 }, { isDone: true })).toEqual(wait);
  });
  it("keeps today's row when finished with a wait", () => {
    const waits = { waitsFor: { count: 1, phones: [ben] } };
    expect(line(waits, { isDone: true })).toEqual({ kind: "wait", wait: waits });
  });
  it("keeps today's row for another album", () => {
    expect(line({ coming: 12 }, { folderId: "f2" })).toEqual(wait);
  });
  it("keeps today's row when too slow", () => {
    expect(line({ coming: 12 }, { bytesPerSecond: 50_000 })).toEqual(wait);
  });
  it("keeps today's row with no speed", () => {
    expect(line({ coming: 12 }, undefined)).toEqual(wait);
  });
  it("names nobody when two phones send", () => {
    expect(line({}, { from: ["a", "c"] })).toEqual(
      speedRow({ kind: "downloading" }, { from: undefined }),
    );
  });
  it("names nobody when a phone nobody knows sends too", () => {
    expect(line({}, { from: ["a", "zz"] })).toEqual(
      speedRow({ kind: "downloading" }, { from: undefined }),
    );
  });
  it("names no sender when none is known", () => {
    expect(line({}, { from: ["zz"] })).toEqual(
      speedRow({ kind: "downloading" }, { from: undefined }),
    );
  });
  it("shows WiFi when every sender is on the same local network", () => {
    expect(line({}, { isLocal: true })).toEqual(
      speedRow({ kind: "downloading" }, { onWifi: true }),
    );
  });
  it("omits WiFi when the senders are not local", () => {
    expect(line({}, { isLocal: false })).toEqual(
      speedRow({ kind: "downloading" }, { onWifi: false }),
    );
  });
  it("shows the number with one decimal below 10", () => {
    expect(line({}, { bytesPerSecond: 1_200_000 })).toEqual(
      speedRow({ kind: "downloading" }, { megabytes: "1.2" }),
    );
  });

  it.each([
    [
      "counts what is saved while downloading all",
      3,
      false,
      { kind: "saved", saved: { here: 3, total: 12 } },
    ],
    [
      "still counts when it stops half way",
      3,
      true,
      { kind: "saved", saved: { here: 3, total: 12 } },
    ],
    ["says when all is saved", 12, true, { kind: "allSaved" }],
  ] as const)("%s", (_name, here, isDone, lead) => {
    const saved = { here, total: 12 };
    const shown = arrivalLine({}, { speed: speed({ isDone }), albumId: "f1", members, saved });
    expect(shown).toEqual(speedRow(lead));
  });
  it("prefers the saved count to the photos coming", () => {
    const saved = { here: 3, total: 12 };
    const shown = arrivalLine({ coming: 2 }, { speed: speed(), albumId: "f1", members, saved });
    expect(shown).toEqual(speedRow({ kind: "saved", saved }));
  });
});
