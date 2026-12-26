import { describe, expect, it } from "vite-plus/test";
import type { DownloadSpeed } from "@justus/core";
import { arrivalLine, type ArrivalLine } from "./arrival-line";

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
  coming?: number;
  onWifi?: boolean;
  from?: string;
  megabytes?: string;
}

function speedRow(lead: string, options: SpeedRowOptions = {}) {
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
    expect(line({ coming: 12 }, {})).toEqual(speedRow("coming", { coming: 12 }));
  });
  it("shows Downloading when none are coming", () => {
    expect(line({}, {})).toEqual(speedRow("downloading"));
  });
  it("drops the waiting part for the speed while photos are coming", () => {
    const both = { coming: 12, waitsFor: { count: 1, phones: [ben] } };
    expect(line(both, {})).toEqual(speedRow("coming", { coming: 12 }));
  });
  it("shows Downloading with a wait but none coming", () => {
    const waits = { waitsFor: { count: 1, phones: [ben] } };
    expect(line(waits, {})).toEqual(speedRow("downloading"));
  });
  it("shows Done when finished with nothing coming or waiting", () => {
    expect(line({}, { isDone: true })).toEqual(speedRow("done"));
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
    expect(line({}, { from: ["a", "c"] })).toEqual(speedRow("downloading", { from: undefined }));
  });
  it("names nobody when a phone nobody knows sends too", () => {
    expect(line({}, { from: ["a", "zz"] })).toEqual(speedRow("downloading", { from: undefined }));
  });
  it("names no sender when none is known", () => {
    expect(line({}, { from: ["zz"] })).toEqual(speedRow("downloading", { from: undefined }));
  });
  it("shows WiFi when every sender is on the same local network", () => {
    expect(line({}, { isLocal: true })).toEqual(speedRow("downloading", { onWifi: true }));
  });
  it("omits WiFi when the senders are not local", () => {
    expect(line({}, { isLocal: false })).toEqual(speedRow("downloading", { onWifi: false }));
  });
  it("shows the number with one decimal below 10", () => {
    expect(line({}, { bytesPerSecond: 1_200_000 })).toEqual(
      speedRow("downloading", { megabytes: "1.2" }),
    );
  });
});
