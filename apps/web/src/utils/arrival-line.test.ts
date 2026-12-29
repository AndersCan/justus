import { describe, expect, it } from "vite-plus/test";
import type { DownloadSpeed } from "@justus/core";
import { arrivalLine, type ArrivalLine, type SpeedLead } from "./arrival-line";

function speed(over: Partial<DownloadSpeed> = {}): DownloadSpeed {
  return {
    folderId: "f1",
    bytesPerSecond: 32_000_000,
    isDone: false,
    ...over,
  };
}

function line(wait: object, over: Partial<DownloadSpeed> | undefined, albumId = "f1"): ArrivalLine {
  return arrivalLine(wait, {
    speed: over === undefined ? undefined : speed(over),
    albumId,
  });
}

const wait = { kind: "wait", wait: { coming: 12 } };
const ben = { key: "b", name: "Ben" };

interface SpeedRowOptions {
  megabytes?: string;
}

function speedRow(lead: SpeedLead, options: SpeedRowOptions = {}): ArrivalLine {
  return { kind: "speed", lead, megabytes: "32", ...options };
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
    [
      "counts to the total when all is saved",
      12,
      true,
      { kind: "saved", saved: { here: 12, total: 12 } },
    ],
  ] as const)("%s", (_name, here, isDone, lead) => {
    const saved = { here, total: 12 };
    const shown = arrivalLine({}, { speed: speed({ isDone }), albumId: "f1", saved });
    expect(shown).toEqual(speedRow(lead));
  });
  it("prefers the saved count to the photos coming", () => {
    const saved = { here: 3, total: 12 };
    const shown = arrivalLine({ coming: 2 }, { speed: speed(), albumId: "f1", saved });
    expect(shown).toEqual(speedRow({ kind: "saved", saved }));
  });
  it("shows no saved count for an album with nothing in it", () => {
    const saved = { here: 0, total: 0 };
    const shown = arrivalLine({}, { speed: speed(), albumId: "f1", saved });
    expect(shown).toEqual(speedRow({ kind: "downloading" }));
  });
  it("shows no saved count, when done, for an album with nothing in it", () => {
    const saved = { here: 0, total: 0 };
    const shown = arrivalLine({}, { speed: speed({ isDone: true }), albumId: "f1", saved });
    expect(shown).toEqual(speedRow({ kind: "downloaded" }));
  });
});
