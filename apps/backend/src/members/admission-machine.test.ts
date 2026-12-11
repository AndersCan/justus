import { admissionMachine, type AdmissionPort, type AdmissionStart } from "./admission-machine.ts";
import { describe, expect, test } from "vite-plus/test";
import { expectAllStatesReached, expectNoDesignErrors } from "@mantaq/inspect";
import { Either } from "@mantaq/utils";
import { recordRuns } from "@mantaq/inspect/record";

function fakePort(overrides: Partial<AdmissionPort> = {}) {
  const calls: string[] = [];
  const port: AdmissionPort = {
    letIn: (role) => {
      calls.push(`letIn:${role}`);
      return Promise.resolve(Either.right());
    },
    turnDown: () => {
      calls.push("turnDown");
      return Promise.resolve(Either.right());
    },
    takeOut: () => {
      calls.push("takeOut");
      return Promise.resolve(Either.right());
    },
    ...overrides,
  };
  return { port, calls };
}

function setup(start: AdmissionStart, overrides: Partial<AdmissionPort> = {}) {
  const fake = fakePort(overrides);
  return { actor: admissionMachine.create({ port: fake.port, start }), calls: fake.calls };
}

function refused() {
  return Promise.resolve(Either.left({ reason: "disk full" }));
}

function thrown() {
  return Promise.reject(new Error("boom"));
}

describe("admission machine", () => {
  test("starts where the lists put the person", () => {
    const member = setup({ kind: "inAlbum", role: "reader" }).actor;
    expect({
      notAsked: setup({ kind: "notAsked" }).actor.state.name,
      asking: setup({ kind: "asking" }).actor.state.name,
      removed: setup({ kind: "removed" }).actor.state.name,
      inAlbum: { state: member.state.name, payload: member.snapshot().payload },
    }).toEqual({
      notAsked: "notAsked",
      asking: "asking",
      removed: "removedFromAlbum",
      inAlbum: { state: "inAlbum", payload: { role: "reader" } },
    });
  });

  test("a request read, then accepted, seats them with the chosen role", async () => {
    const { actor, calls } = setup({ kind: "notAsked" });
    actor.send({ type: "requestRead" });
    actor.send({ type: "adminAccepted", payload: { role: "reader" } });
    await actor.settled();
    expect({ state: actor.state.name, payload: actor.snapshot().payload, calls }).toEqual({
      state: "inAlbum",
      payload: { role: "reader" },
      calls: ["letIn:reader"],
    });
  });

  test("a seat that cannot be saved leaves the request waiting", async () => {
    for (const letIn of [refused, thrown]) {
      const { actor } = setup({ kind: "asking" }, { letIn });
      actor.send({ type: "adminAccepted", payload: { role: "member" } });
      await actor.settled();
      expect(actor.state.name).toBe("asking");
    }
  });

  test("a No is saved and no request waits after it", async () => {
    const { actor, calls } = setup({ kind: "asking" });
    actor.send({ type: "adminDeclined" });
    await actor.settled();
    expect({ state: actor.state.name, calls }).toEqual({ state: "notAsked", calls: ["turnDown"] });
  });

  test("a No that cannot be saved leaves the request waiting", async () => {
    for (const turnDown of [refused, thrown]) {
      const { actor } = setup({ kind: "asking" }, { turnDown });
      actor.send({ type: "adminDeclined" });
      await actor.settled();
      expect(actor.state.name).toBe("asking");
    }
  });

  test("a removed person is taken off the lists and ends removed", async () => {
    const { actor, calls } = setup({ kind: "inAlbum", role: "member" });
    actor.send({ type: "adminRemoved" });
    await actor.settled();
    expect({ state: actor.state.name, calls }).toEqual({
      state: "removedFromAlbum",
      calls: ["takeOut"],
    });
  });

  test("a removal that cannot be saved keeps them in with their role", async () => {
    for (const takeOut of [refused, thrown]) {
      const { actor } = setup({ kind: "inAlbum", role: "reader" }, { takeOut });
      actor.send({ type: "adminRemoved" });
      await actor.settled();
      expect({ state: actor.state.name, payload: actor.snapshot().payload }).toEqual({
        state: "inAlbum",
        payload: { role: "reader" },
      });
    }
  });
});

describe("admission machine ignores what the state does not allow", () => {
  test("Accept or No with no request changes nothing and writes nothing", async () => {
    const { actor, calls } = setup({ kind: "notAsked" });
    actor.send({ type: "adminAccepted", payload: { role: "member" } });
    actor.send({ type: "adminDeclined" });
    await actor.settled();
    expect({ state: actor.state.name, calls }).toEqual({ state: "notAsked", calls: [] });
  });

  test("a request after removal is not answered", async () => {
    const { actor, calls } = setup({ kind: "removed" });
    actor.send({ type: "requestRead" });
    actor.send({ type: "adminAccepted", payload: { role: "member" } });
    actor.send({ type: "adminRemoved" });
    await actor.settled();
    expect({ state: actor.state.name, calls }).toEqual({ state: "removedFromAlbum", calls: [] });
  });

  test("Remove before they are in changes nothing", async () => {
    for (const kind of ["notAsked", "asking"] as const) {
      const { actor, calls } = setup({ kind });
      actor.send({ type: "adminRemoved" });
      await actor.settled();
      expect({ state: actor.state.name, calls }).toEqual({ state: kind, calls: [] });
    }
  });

  test("Accept for someone already in the album changes nothing", async () => {
    const { actor, calls } = setup({ kind: "inAlbum", role: "reader" });
    actor.send({ type: "adminAccepted", payload: { role: "member" } });
    actor.send({ type: "adminDeclined" });
    await actor.settled();
    expect({ state: actor.state.name, payload: actor.snapshot().payload, calls }).toEqual({
      state: "inAlbum",
      payload: { role: "reader" },
      calls: [],
    });
  });

  test("a second Accept while the seat is saved writes once", async () => {
    const { actor, calls } = setup({ kind: "asking" });
    actor.send({ type: "adminAccepted", payload: { role: "member" } });
    actor.send({ type: "adminAccepted", payload: { role: "reader" } });
    await actor.settled();
    expect({ state: actor.state.name, payload: actor.snapshot().payload, calls }).toEqual({
      state: "inAlbum",
      payload: { role: "member" },
      calls: ["letIn:member"],
    });
  });
});

describe("admission design", () => {
  const target = {
    machine: admissionMachine,
    payloads: { adminAccepted: [{ role: "member" as const }, { role: "reader" as const }] },
  };
  test("has no design errors", () => {
    expectNoDesignErrors(target);
  });
  test("reaches every state", () => {
    expectAllStatesReached(target);
  });
});

const make = recordRuns(admissionMachine);

test("Nils lets Ben in after Ben asks", async () => {
  const actor = make.create();
  actor.send({ type: "requestRead" });
  actor.send({ type: "adminAccepted", payload: { role: "member" } });
  await actor.settled();
  expect(actor.state.name).toBe("inAlbum");
});

test("Nils says no to Ben", async () => {
  const actor = make.create();
  actor.send({ type: "requestRead" });
  actor.send({ type: "adminDeclined" });
  await actor.settled();
  expect(actor.state.name).toBe("notAsked");
});

test("Nils lets Ben in, then removes him", async () => {
  const actor = make.create();
  actor.send({ type: "requestRead" });
  actor.send({ type: "adminAccepted", payload: { role: "reader" } });
  await actor.settled();
  actor.send({ type: "adminRemoved" });
  await actor.settled();
  expect(actor.state.name).toBe("removedFromAlbum");
});

test("Ben's seat cannot be saved, and his request still waits", async () => {
  const actor = make.create();
  actor.send({ type: "requestRead" });
  actor.send({ type: "adminAccepted", payload: { role: "member" } });
  actor.inject({ type: "seatFailed", payload: { reason: "The list could not be saved" } });
  await actor.settled();
  expect(actor.state.name).toBe("asking");
});
