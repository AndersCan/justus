import { VirtualClock } from "@mantaq/core";
import { expectAllStatesReached, expectNoDesignErrors, type InspectTarget } from "@mantaq/inspect";
import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import {
  askForFormatMachine,
  type AskForFormatPort,
  MAKER_TIME_MS,
  type OfferCheck,
} from "./ask-for-format-machine";

const make = recordRuns(askForFormatMachine);
const phones = ["this phone", "ben", "eva"];
const BEACH = "/made/beach/1.jpg";

interface WorldOptions {
  checks?: OfferCheck[];
}

function world({ checks = [] }: WorldOptions = {}) {
  const asked: string[] = [];
  const port: AskForFormatPort = {
    askPhone: (phone) => asked.push(phone),
    checkFile: async () => checks.shift() ?? "accepted",
  };
  return { asked, port };
}

function refused(phone: string, options: { why: "no" | "cannot" | "later" }) {
  return { type: "phoneRefused", payload: { phone, why: options.why } } as const;
}

function made(phone: string) {
  return { type: "jpegMade", payload: { phone, path: BEACH } } as const;
}

function connected(phone: string) {
  return { type: "phoneConnected", payload: { phone } } as const;
}

test("Ada's own phone makes the JPEG, and nobody else is asked", async () => {
  const { asked, port } = world();
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(made("this phone"));
  await actor.settled();
  expect({ state: actor.state.name, asked }).toEqual({ state: "gotJpeg", asked: ["this phone"] });
});

test("Ada's phone cannot, so Ben's phone makes the JPEG", async () => {
  const { asked, port } = world();
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(refused("this phone", { why: "cannot" }));
  actor.send(made("ben"));
  await actor.settled();
  expect({ state: actor.state.name, asked }).toEqual({
    state: "gotJpeg",
    asked: ["this phone", "ben"],
  });
});

test("Ben's phone takes too long and Eva's goes away, so the photo waits for the next phone", async () => {
  const clock = VirtualClock();
  const { asked, port } = world();
  const actor = make.create({ clock, port });
  actor.send(refused("this phone", { why: "cannot" }));
  clock.advance(MAKER_TIME_MS);
  actor.send({ type: "phoneLeft", payload: { phone: "eva" } });
  expect({ state: actor.state.name, asked }).toEqual({ state: "waitingForPhone", asked: phones });
  actor.send(connected("ben"));
  actor.send(made("ben"));
  await actor.settled();
  expect({ state: actor.state.name, asked }).toEqual({
    state: "gotJpeg",
    asked: [...phones, "ben"],
  });
});

test("Ben's phone said it cannot, and is not asked again when it comes back", () => {
  const { asked, port } = world();
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(refused("this phone", { why: "cannot" }));
  actor.send(refused("ben", { why: "cannot" }));
  actor.send(refused("eva", { why: "later" }));
  actor.send(connected("ben"));
  expect({ state: actor.state.name, asked }).toEqual({ state: "waitingForPhone", asked: phones });
});

test("Ben's phone saves its battery, and makes the JPEG when it is asked again", async () => {
  const { asked, port } = world();
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(refused("this phone", { why: "cannot" }));
  actor.send(refused("ben", { why: "later" }));
  actor.send(refused("eva", { why: "cannot" }));
  actor.send({ type: "pauseOver", payload: { phone: "ben" } });
  actor.send(made("ben"));
  await actor.settled();
  expect({ state: actor.state.name, asked }).toEqual({
    state: "gotJpeg",
    asked: [...phones, "ben"],
  });
});

test("Ben's JPEG still names the place, so it is not shown and Eva's phone is asked", async () => {
  const { asked, port } = world({ checks: ["refused"] });
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send(refused("this phone", { why: "cannot" }));
  actor.send(made("ben"));
  await actor.settled();
  expect({ state: actor.state.name, asked }).toEqual({ state: "askingPhone", asked: phones });
});

test("Ada closes the photo while Ben's phone works on it", () => {
  const { port } = world();
  const actor = make.create({ clock: VirtualClock(), port });
  actor.send({ type: "closePhoto" });
  expect(actor.state.name).toBe("photoClosed");
});

const target: InspectTarget = {
  machine: askForFormatMachine,
  payloads: {
    jpegMade: [
      { phone: "this phone", path: BEACH },
      { phone: "ben", path: BEACH },
    ],
    phoneRefused: [
      { phone: "this phone", why: "cannot" },
      { phone: "ben", why: "later" },
    ],
    phoneConnected: [{ phone: "ben" }],
    phoneLeft: [{ phone: "ben" }],
    pauseOver: [{ phone: "ben" }],
  },
};

test("the design has no errors, and every state can be reached", () => {
  expect(() => expectNoDesignErrors(target)).not.toThrow();
  expect(() => expectAllStatesReached(target)).not.toThrow();
});
