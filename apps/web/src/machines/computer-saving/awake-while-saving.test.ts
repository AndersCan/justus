import type { ComputerSaving, ComputersSummary } from "@justus/core";
import { expect, test } from "vite-plus/test";

import { createAwakeWhileSaving, staysAwake } from "./awake-while-saving";

function savingOf(overrides: Partial<ComputerSaving> = {}): ComputerSaving {
  return {
    albums: 1,
    albumsLeft: 0,
    photos: 10,
    photosLeft: 1,
    isPhoneConnected: true,
    ...overrides,
  };
}

function summaryOf(overrides: Partial<ComputersSummary> = {}): ComputersSummary {
  return {
    isComputer: false,
    computers: [],
    owner: { identity: "me", name: "", isShutOut: false },
    saving: savingOf(),
    ...overrides,
  };
}

function fakePorts() {
  const calls = { kept: 0, released: 0 };
  const ports = {
    keepScreenAwake() {
      calls.kept += 1;
      return () => {
        calls.released += 1;
      };
    },
  };
  return { calls, ports };
}

test("staysAwake is false on a computer, which saves with its screen off", () => {
  expect(staysAwake(summaryOf({ isComputer: true }))).toBe(false);
});

test("staysAwake is false without an owner, when shut out, or when starting over", () => {
  expect(staysAwake(summaryOf({ owner: undefined }))).toBe(false);
  const shutOut = { identity: "me", name: "", isShutOut: true };
  expect(staysAwake(summaryOf({ owner: shutOut }))).toBe(false);
  const startingOver = { identity: "me", name: "", isShutOut: false, willStartOver: true as const };
  expect(staysAwake(summaryOf({ owner: startingOver }))).toBe(false);
});

test("staysAwake is false without a saving, with the phone disconnected, or with the disk full or without WiFi", () => {
  expect(staysAwake(summaryOf({ saving: undefined }))).toBe(false);
  expect(staysAwake(summaryOf({ saving: savingOf({ isPhoneConnected: false }) }))).toBe(false);
  expect(staysAwake(summaryOf({ saving: savingOf({ isFull: true }) }))).toBe(false);
  expect(staysAwake(summaryOf({ saving: savingOf({ isWaitingForWifi: true }) }))).toBe(false);
});

test("staysAwake is false when neither photos nor albums are left", () => {
  expect(staysAwake(summaryOf({ saving: savingOf({ photosLeft: 0, albumsLeft: 0 }) }))).toBe(false);
});

test("staysAwake is true in any other case", () => {
  expect(staysAwake(summaryOf())).toBe(true);
  expect(staysAwake(summaryOf({ saving: savingOf({ photosLeft: 0, albumsLeft: 1 }) }))).toBe(true);
});

test("createAwakeWhileSaving keeps the screen on once over a stretch of true reads", () => {
  const { calls, ports } = fakePorts();
  const awake = createAwakeWhileSaving(ports);
  awake.read(summaryOf());
  awake.read(summaryOf());
  awake.read(summaryOf());
  expect(calls).toEqual({ kept: 1, released: 0 });
});

test("createAwakeWhileSaving calls the released function once on a false read while awake", () => {
  const { calls, ports } = fakePorts();
  const awake = createAwakeWhileSaving(ports);
  awake.read(summaryOf());
  awake.read(summaryOf({ isComputer: true }));
  awake.read(summaryOf({ isComputer: true }));
  expect(calls).toEqual({ kept: 1, released: 1 });
});

test("createAwakeWhileSaving lets the screen go off when it is stopped", () => {
  const { calls, ports } = fakePorts();
  const awake = createAwakeWhileSaving(ports);
  awake.read(summaryOf());
  awake.stop();
  awake.stop();
  expect(calls).toEqual({ kept: 1, released: 1 });
});

test("createAwakeWhileSaving does nothing on a false read while not awake", () => {
  const { calls, ports } = fakePorts();
  const awake = createAwakeWhileSaving(ports);
  awake.read(summaryOf({ isComputer: true }));
  expect(calls).toEqual({ kept: 0, released: 0 });
});

test("createAwakeWhileSaving keeps the screen on again after a true read follows a release", () => {
  const { calls, ports } = fakePorts();
  const awake = createAwakeWhileSaving(ports);
  awake.read(summaryOf());
  awake.read(summaryOf({ isComputer: true }));
  awake.read(summaryOf());
  expect(calls).toEqual({ kept: 2, released: 1 });
});
