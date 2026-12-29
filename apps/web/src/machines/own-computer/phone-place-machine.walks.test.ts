import { CoreError } from "@ekrooh/bare/core";
import { NewPhoneError, type NewPhoneQuestion, type NewPhoneSummary } from "@justus/core";
import { recordRuns } from "@mantaq/inspect/record";
import { onOutput } from "@mantaq/sugar";
import { expect, test } from "vite-plus/test";
import {
  answerLater,
  answerNewPhone,
  openQuestion,
  phonePlaceMachine,
  type PhonePlacePort,
  phonePlaceRead,
  saidNotMine,
} from "./phone-place-machine";
import { watchWalk } from "../walk-end";

const make = recordRuns(phonePlaceMachine);
const question: NewPhoneQuestion = {
  phone: "0b".repeat(32),
  computer: "Home Mac",
  isFollowed: false,
  endsAt: 1,
};
const tookOver: NewPhoneQuestion = {
  phone: question.phone,
  computer: question.computer,
  isFollowed: true,
};
const asks: NewPhoneSummary = { questions: [question] };
const moved: NewPhoneSummary = { questions: [], isMoved: true };
const theirs: NewPhoneSummary = { questions: [] };

/** The backend saves each answer, and the person unlocks the phone. */
const port: PhonePlacePort = {
  answer: (options) => Promise.resolve([null, options.isMine ? moved : theirs]),
  askPhone: () => Promise.resolve("unlocked"),
};

interface AskedOptions {
  port?: Partial<PhonePlacePort>;
  stand?: NewPhoneSummary;
}

/** Home Mac named a new phone, and Anders's old phone hears of it. */
function asked(options: AskedOptions = {}) {
  const { port: own, stand = asks } = options;
  const actor = make.create({ port: { ...port, ...own } });
  const end = watchWalk(actor);
  actor.send(phonePlaceRead.create({ stand }));
  return { actor, end };
}

test("Anders has both phones and says the new one is his", async () => {
  const calls: unknown[] = [];
  const { actor, end } = asked({
    port: {
      askPhone() {
        calls.push("unlock");
        return port.askPhone();
      },
      answer(options) {
        calls.push(options);
        return port.answer(options);
      },
    },
  });
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: true }));
  await actor.settled();
  expect(calls).toEqual(["unlock", { phone: question.phone, isMine: true }]);
  expect(end()).toEqual({ state: "movedToNewPhone", payload: undefined, told: [] });
});

test("Anders says yes but doesn't unlock his phone, and nothing is answered", async () => {
  const answered: unknown[] = [];
  const { actor, end } = asked({
    port: {
      askPhone: () => Promise.resolve("notUnlocked"),
      answer(options) {
        answered.push(options);
        return port.answer(options);
      },
    },
  });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: true }));
  await actor.settled();
  expect(answered).toEqual([]);
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
});

test("The new phone takes over while Anders's old phone waits for his unlock, and the question says so", async () => {
  const { actor, end } = asked({ port: { askPhone: () => Promise.resolve("notUnlocked") } });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: true }));
  const stand: NewPhoneSummary = { questions: [tookOver], isMoved: true };
  actor.send(phonePlaceRead.create({ stand }));
  await actor.settled();
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
  expect(actor.snapshot().context).toEqual({ stand, asked: tookOver });
});

test("A thief brings in a phone with the stolen Home Mac, and Anders says it isn't his", async () => {
  const { actor, end } = asked({
    port: { askPhone: () => Promise.reject(new Error("not asked")) },
  });
  const removed: string[] = [];
  onOutput(actor, (output) => {
    if (saidNotMine.is(output)) removed.push(output.payload.computer);
  });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  expect(end()).toEqual({ state: "beingTheirPhone", payload: undefined, told: ["saidNotMine"] });
  expect(removed).toEqual(["Home Mac"]);
});

test("Anders answers later, and opens the question again", async () => {
  const { actor, end } = asked();
  actor.send(answerLater.create({ phone: question.phone }));
  actor.send(phonePlaceRead.create({ stand: asks }));
  expect(end()).toEqual({ state: "answeringLater", payload: undefined, told: [] });
  actor.send(openQuestion.create());
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: true }));
  await actor.settled();
  expect(end()).toEqual({ state: "movedToNewPhone", payload: undefined, told: [] });
});

test("Anders put the question away, and another new phone asks", () => {
  const { actor, end } = asked();
  actor.send(answerLater.create({ phone: question.phone }));
  const other: NewPhoneQuestion = { ...question, phone: "1b".repeat(32) };
  actor.send(phonePlaceRead.create({ stand: { questions: [other] } }));
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
  expect(actor.snapshot().context.asked).toEqual(other);
});

test("Anders's no isn't saved, and he tries again", async () => {
  let tries = 0;
  const notSaved = new CoreError(NewPhoneError.WRITE_FAILED, "not saved");
  const { actor, end } = asked({
    port: {
      answer(options) {
        tries += 1;
        return tries === 1 ? Promise.resolve([notSaved, null]) : port.answer(options);
      },
    },
  });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  expect(end()).toEqual({ state: "answerNotSaved", payload: { isMine: false }, told: [] });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  expect(end()).toEqual({ state: "beingTheirPhone", payload: undefined, told: ["saidNotMine"] });
});

test("Anders finds the lost phone after the new one took over, and says it isn't his", async () => {
  const { actor, end } = asked({ stand: { questions: [tookOver], isMoved: true } });
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
  expect(actor.snapshot().context.asked).toEqual(tookOver);
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  expect(end()).toEqual({ state: "beingTheirPhone", payload: undefined, told: ["saidNotMine"] });
});

test("The old phone says no, and the new phone gets nothing more", () => {
  const cameBack = { computer: "Home Mac", endsAt: 1 };
  const { actor, end } = asked({
    stand: { questions: [], cameBack: { ...cameBack, state: "waiting" } },
  });
  expect(end()).toEqual({ state: "beingTheirPhone", payload: undefined, told: [] });
  actor.send(
    phonePlaceRead.create({
      stand: { questions: [], cameBack: { computer: "Home Mac", state: "refused" } },
    }),
  );
  expect(end()).toEqual({ state: "refusedByOldPhone", payload: undefined, told: [] });
});

test("Anders opens his old phone after he moved to the new one", () => {
  const { end } = asked({ stand: moved });
  expect(end()).toEqual({ state: "movedToNewPhone", payload: undefined, told: [] });
});

test("Anders taps Not mine twice while two new phones ask, and only the first is answered", async () => {
  const other: NewPhoneQuestion = { ...question, phone: "1b".repeat(32) };
  const answered: unknown[] = [];
  const { actor, end } = asked({
    stand: { questions: [question, other] },
    port: {
      answer(options) {
        answered.push(options);
        return Promise.resolve([null, { questions: [other] }]);
      },
    },
  });
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  expect(answered).toEqual([{ phone: question.phone, isMine: false }]);
  expect(end().state).toBe("answeringLater");
  actor.send(openQuestion.create());
  expect(end().state).toBe("askingAboutNewPhone");
  expect(actor.snapshot().context.asked).toEqual(other);
});

test("Another new phone asks just as Anders taps Not now and Not mine, and his taps answer nothing", async () => {
  const other: NewPhoneQuestion = { ...question, phone: "1b".repeat(32) };
  const answered: unknown[] = [];
  const { actor, end } = asked({
    port: {
      answer(options) {
        answered.push(options);
        return port.answer(options);
      },
    },
  });
  actor.send(phonePlaceRead.create({ stand: { questions: [other] } }));
  // His screen still showed the first one.
  actor.send(answerLater.create({ phone: question.phone }));
  actor.send(answerNewPhone.create({ phone: question.phone, isMine: false }));
  await actor.settled();
  expect(answered).toEqual([]);
  expect(end()).toEqual({ state: "askingAboutNewPhone", payload: undefined, told: [] });
  expect(actor.snapshot().context.asked).toEqual(other);
});
