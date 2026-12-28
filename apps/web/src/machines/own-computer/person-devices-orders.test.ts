import { VirtualClock } from "@mantaq/core";
import { expect, test } from "vite-plus/test";
import {
  computerShowedSignature,
  computerWasShutOut,
  newPhoneShown,
  OLD_PHONE_ANSWER_MS,
  oldPhoneAgreed,
  oldPhoneRefused,
  personDevicesMachine,
  personLetIn,
} from "./person-devices-machine";

const phone = "Anders's phone";
const computer = "Home Mac";
const newPhone = "new phone";

type Step =
  | "shown"
  | "signed"
  | "no"
  | "shutOut"
  | "time"
  | "secondShown"
  | "secondTime"
  | "secondYes";

function orders(steps: Step[]): Step[][] {
  if (steps.length <= 1) return [steps];
  return steps.flatMap((step, at) =>
    orders(steps.filter((_, other) => other !== at)).map((rest) => [step, ...rest]),
  );
}

/** Where a phone in the album ends when it hears the steps in this order. */
function endAfter(order: Step[]) {
  const clock = VirtualClock();
  const actor = personDevicesMachine.create({ clock });
  const officeMac = "Office Mac";
  const play: Record<Step, () => void> = {
    shown: () => actor.send(newPhoneShown.create({ newPhone, broughtBy: computer })),
    signed: () => actor.send(computerShowedSignature.create({ computer })),
    no: () => actor.send(oldPhoneRefused.create({ newPhone })),
    shutOut: () => actor.send(computerWasShutOut.create({ computer, saidBy: phone })),
    time: () => clock.advance(OLD_PHONE_ANSWER_MS),
    secondShown: () =>
      actor.send(newPhoneShown.create({ newPhone: "second phone", broughtBy: computer })),
    secondTime: () => clock.advance(OLD_PHONE_ANSWER_MS),
    secondYes: () => actor.send(oldPhoneAgreed.create({ newPhone: "second phone" })),
  };
  actor.send(personLetIn.create({ phone }));
  actor.send(computerShowedSignature.create({ computer: officeMac }));
  for (const step of order) play[step]();
  return JSON.stringify(actor.snapshot().payload);
}

test("a no and a shut-out end the same on every phone, in whatever order they are heard", () => {
  const steps: Step[] = ["signed", "shown", "time", "no", "shutOut", "secondShown", "secondTime"];
  const ends = new Set(orders(steps).map(endAfter));
  expect([...ends]).toEqual([JSON.stringify({ phone, computers: ["Office Mac"] })]);
});

test("a shut-out of the computer that brought the new phone is a no to both, in whatever order", () => {
  const ends = new Set(orders(["signed", "shown", "time", "shutOut"]).map(endAfter));
  expect([...ends]).toEqual([JSON.stringify({ phone, computers: ["Office Mac"] })]);
});

test("a yes from a phone that was refused counts for nothing, in whatever order", () => {
  const steps: Step[] = ["signed", "shown", "time", "no", "shutOut", "secondShown", "secondYes"];
  const ends = new Set(orders(steps).map(endAfter));
  expect([...ends]).toEqual([JSON.stringify({ phone, computers: ["Office Mac"] })]);
});

test("a phone that was replaced does not come back when its computer names it again", () => {
  const end = endAfter(["signed", "shown", "time", "secondShown", "secondTime", "shown", "time"]);
  expect(end).toEqual(
    JSON.stringify({ phone: "second phone", computers: ["Office Mac", "Home Mac"] }),
  );
});
