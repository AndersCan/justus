import { VirtualClock } from "@mantaq/core";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  clearPhotosMachine,
  type ClearRoundPort,
  HOLD_ANSWER_MS,
  keptIn,
} from "./clear-photos-machine";

const make = recordRuns(clearPhotosMachine);

function phone(changes: Partial<ClearRoundPort> = {}) {
  const done: string[] = [];
  function note(step: string, ids: readonly string[]): void {
    done.push(`${step} ${ids.join("+")}`);
  }
  const port: ClearRoundPort = {
    withdrawNotes: async (ids) => note("withdraw", ids),
    askPhones: (ids) => note("ask", ids),
    clearBytes: async (ids) => {
      note("clear", ids);
      return ids;
    },
    putNotesBack: async (ids) => note("put back", ids),
    ...changes,
  };
  return { done, port };
}

function confirmed(...ids: string[]) {
  return { type: "phoneConfirmed", payload: { ids } } as const;
}

test("Ben has both photos, and Ada's phone clears them", async () => {
  const { done, port } = phone();
  const actor = make.create({ clock: VirtualClock(), port });
  await actor.settled();
  actor.send(confirmed("beach", "cabin"));
  await actor.settled();
  expect({ state: actor.state.name, done }).toEqual({
    state: "clearedAll",
    done: ["withdraw beach+cabin", "ask beach+cabin", "clear beach+cabin"],
  });
});

test("Ben has one of the two photos, and the other stays on Ada's phone", async () => {
  const clock = VirtualClock();
  const { done, port } = phone();
  const actor = make.create({ clock, port });
  await actor.settled();
  actor.send(confirmed("beach"));
  expect(actor.state.name).toBe("askingPhones");
  clock.advance(HOLD_ANSWER_MS);
  await actor.settled();
  expect({ state: actor.state.name, kept: keptIn(actor.snapshot().context), done }).toEqual({
    state: "clearedSome",
    kept: ["cabin"],
    done: ["withdraw beach+cabin", "ask beach+cabin", "clear beach", "put back cabin"],
  });
});

test("Nobody answers Ada's phone, and both photos stay", async () => {
  const clock = VirtualClock();
  const { done, port } = phone();
  const actor = make.create({ clock, port });
  await actor.settled();
  clock.advance(HOLD_ANSWER_MS);
  await actor.settled();
  expect({ state: actor.state.name, done }).toEqual({
    state: "keptAll",
    done: ["withdraw beach+cabin", "ask beach+cabin", "put back beach+cabin"],
  });
});

test("Ben has one of the two photos and nobody else is connected, so Ada's phone does not wait for the other", async () => {
  const { done, port } = phone();
  const actor = make.create({ clock: VirtualClock(), port });
  await actor.settled();
  actor.send(confirmed("beach"));
  actor.send({ type: "everyoneAnswered" });
  await actor.settled();
  expect({ state: actor.state.name, done }).toEqual({
    state: "clearedSome",
    done: ["withdraw beach+cabin", "ask beach+cabin", "clear beach", "put back cabin"],
  });
});

test("Ben answers that he has neither photo, and both stay", async () => {
  const { done, port } = phone();
  const actor = make.create({ clock: VirtualClock(), port });
  await actor.settled();
  actor.send({ type: "everyoneAnswered" });
  await actor.settled();
  expect({ state: actor.state.name, done }).toEqual({
    state: "keptAll",
    done: ["withdraw beach+cabin", "ask beach+cabin", "put back beach+cabin"],
  });
});

test("Ben has both photos, but one is still being sent and stays", async () => {
  const { port } = phone({ clearBytes: async () => ["beach"] });
  const actor = make.create({ clock: VirtualClock(), port });
  await actor.settled();
  actor.send(confirmed("beach", "cabin"));
  await actor.settled();
  expect({ state: actor.state.name, kept: keptIn(actor.snapshot().context) }).toEqual({
    state: "clearedSome",
    kept: ["cabin"],
  });
});

test("Ada's phone cannot take its notes back, so it asks nobody and clears nothing", async () => {
  const { done, port } = phone({ withdrawNotes: () => Promise.reject(new Error("disk full")) });
  const actor = make.create({ clock: VirtualClock(), port });
  await actor.settled();
  expect({ state: actor.state.name, done }).toEqual({
    state: "keptAll",
    done: ["put back beach+cabin"],
  });
});

const target: InspectTarget = {
  machine: clearPhotosMachine,
  payloads: {
    bytesCleared: [{ ids: [] }, { ids: ["beach"] }, { ids: ["beach", "cabin"] }],
    phoneConfirmed: [{ ids: ["beach"] }, { ids: ["beach", "cabin"] }],
  },
};

test("the design has no errors, and every state can be reached", () => {
  expect(() => expectNoDesignErrors(target)).not.toThrow();
  expect(() => expectAllStatesReached(target)).not.toThrow();
});
