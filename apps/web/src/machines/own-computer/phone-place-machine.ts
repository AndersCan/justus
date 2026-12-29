import type { NewPhoneQuestion, NewPhoneSummary } from "@justus/core";
import { Actor, event, machine, state } from "@mantaq/core";
import { gateway, type NewPhoneAnswer } from "../../gateway";
import type { PhoneUnlock } from "../kid-mode-machine";

/**
 * Which phone is the person's, on that phone itself. An old phone asks whether a new one that came through
 * their computer is theirs, and shows nothing else once the new one took its place. A new one says until
 * when the old one can say no, and shows nothing else after a no (docs/adr/0011-a-lost-phone.md).
 */

export interface PhonePlacePort {
  answer: (typeof gateway.newPhone)["answer"];
  /** Asks for the phone's own unlock. A phone without one has none to give. */
  askPhone: () => Promise<PhoneUnlock>;
}

/** For a phone without a screen lock, and the drawing. */
const withoutLock: PhonePlacePort = {
  answer: (said) => gateway.newPhone.answer(said),
  askPhone: () => Promise.resolve("noScreenLock"),
};

/** `named`: on a computer, the phone that came with its code last. */
type Stand = Pick<
  NewPhoneSummary,
  "questions" | "isMoved" | "cameBack" | "willStartOver" | "named"
>;

/** `stand`: what the backend said last. `asked`: the new phone the sheet is about. Here and not in the states: a new time in the same state has to be drawn. */
type PhonePlaceContext = { stand: Stand; asked?: NewPhoneQuestion };

const ordinary: PhonePlaceContext = { stand: { questions: [] } };

type Answer = { isMine: boolean };

/** This is the person's phone, or a new one that waits to be. */
const beingTheirPhone = state("beingTheirPhone")();
/** A computer brought in a new phone. The sheet asks whether it is the person's, and says what each answer does. */
const askingAboutNewPhone = state("askingAboutNewPhone")();
/** The person answers later. Settings › Your computers has the question, and it comes back when Justus opens. */
const answeringLater = state("answeringLater")();
/** A yes asks for the phone's unlock first. Then the answer is signed and saved. */
const savingAnswer = state("savingAnswer")<Answer>();
/** The answer was not saved. */
const answerNotSaved = state("answerNotSaved")<Answer>();
/** The new phone is the person's phone now. This one gets nothing more, and shows nothing else. */
const movedToNewPhone = state("movedToNewPhone")();
/** This is a new phone, and the old one said no. It gets nothing, and shows nothing else. */
const refusedByOldPhone = state("refusedByOldPhone")();

/** The backend says how this phone stands. */
export const phonePlaceRead = event("phonePlaceRead")<{ stand: Stand }>();
/** The person says whether the new phone is theirs. `phone`: the one on their screen. */
export const answerNewPhone = event("answerNewPhone")<NewPhoneAnswer>();
/** The person closes the sheet without an answer. `phone`: the one on their screen. */
export const answerLater = event("answerLater")<Pick<NewPhoneAnswer, "phone">>();
/** The person opens the question again. */
export const openQuestion = event("openQuestion")();

/** The answer counts. */
const answerSaved = event("answerSaved")<{ stand: Stand }>();
/** The answer was not saved. */
const answerFailed = event("answerFailed")<Answer>();
/** The person did not unlock the phone, so nothing was answered. */
const phoneNotUnlocked = event("phoneNotUnlocked")();

/** Tells the app that the person said no: the albums are safe, and the computer is removed. */
export const saidNotMine = event("saidNotMine")<{ computer: string }>();

/** A new phone that still waits has no say over the person's computers yet, so its no removes none. */
export function mayRemoveComputer(stand: Stand): boolean {
  return stand.cameBack?.state !== "waiting";
}

interface StandOptions {
  /** The question that shows, or that the person left for later. */
  asked?: NewPhoneQuestion;
  isLater: boolean;
}

/** What shows for what the backend said. A question that is open comes before everything else. */
function showing(stand: Stand, options: StandOptions) {
  const { asked, isLater } = options;
  const open = stand.questions.find(({ phone }) => phone === asked?.phone);
  const question = open ?? stand.questions[0];
  if (question !== undefined) {
    const isLeft = isLater && question.phone === asked?.phone;
    return {
      state: isLeft ? answeringLater : askingAboutNewPhone,
      context: { stand, asked: question },
    };
  }
  const isRefused = stand.cameBack?.state === "refused";
  const place = stand.isMoved ? movedToNewPhone : isRefused ? refusedByOldPhone : beingTheirPhone;
  return { state: place, context: { stand } };
}

interface SaveOptions extends Answer {
  asked: NewPhoneQuestion;
}

async function save(port: PhonePlacePort, options: SaveOptions) {
  const { asked, isMine } = options;
  // Whoever has this phone unlocked in their hand could else give the albums away.
  if (isMine && (await port.askPhone()) === "notUnlocked") return phoneNotUnlocked.create();
  const [error, summary] = await port.answer({ phone: asked.phone, isMine });
  return error === null ? answerSaved.create({ stand: summary }) : answerFailed.create({ isMine });
}

export const phonePlaceMachine = machine("phonePlace", {
  create: (options: { port?: PhonePlacePort }) => {
    const { port = withoutLock } = options;
    return Actor({
      inputs: [phonePlaceRead, answerNewPhone, answerLater, openQuestion],
      internal: [answerSaved, answerFailed, phoneNotUnlocked],
      outputs: [saidNotMine],
      states: [
        beingTheirPhone,
        askingAboutNewPhone,
        answeringLater,
        savingAnswer,
        answerNotSaved,
        movedToNewPhone,
        refusedByOldPhone,
      ],
      initial: beingTheirPhone,
      context: ordinary,
      setup: (m) => {
        const places = [
          beingTheirPhone,
          askingAboutNewPhone,
          answeringLater,
          movedToNewPhone,
          refusedByOldPhone,
        ];

        for (const from of [
          beingTheirPhone,
          askingAboutNewPhone,
          answerNotSaved,
          movedToNewPhone,
          refusedByOldPhone,
        ]) {
          m.state(from)
            /** A new phone came or was answered about, or the old phone answered. */
            .on(phonePlaceRead, {
              to: places,
              handler: (e, { context }) => {
                const { asked } = context.get();
                const next = showing(e.payload.stand, { asked, isLater: false });
                context.set(next.context);
                return { state: next.state };
              },
            });
        }

        m.state(answeringLater)
          /** The question stays put away, unless it is about another phone or over. */
          .on(phonePlaceRead, {
            to: places,
            handler: (e, { context }) => {
              const { asked } = context.get();
              const next = showing(e.payload.stand, { asked, isLater: true });
              context.set(next.context);
              return { state: next.state };
            },
          })
          /** The sheet opens again. */
          .on(openQuestion, {
            to: [askingAboutNewPhone],
            handler: () => ({ state: askingAboutNewPhone }),
          });

        for (const from of [askingAboutNewPhone, answerNotSaved]) {
          m.state(from)
            /** Yes gives the albums to the new phone. No sends it away, with the computer that brought it. */
            .on(answerNewPhone, {
              to: [savingAnswer],
              handler: (e, { context }) => {
                const { phone, isMine } = e.payload;
                // The answer was about a phone that left the screen meanwhile.
                if (phone !== context.get().asked?.phone) return {};
                return { state: savingAnswer.create({ isMine }) };
              },
            })
            /** The sheet closes. Silence is a yes once the time is over. */
            .on(answerLater, {
              to: [answeringLater],
              handler: (e, { context }) => {
                return e.payload.phone === context.get().asked?.phone
                  ? { state: answeringLater }
                  : {};
              },
            });
        }

        m.state(savingAnswer)
          /** Asks for the unlock before a yes, and saves the answer. */
          .effect({
            name: "savingAnswer",
            sends: [answerSaved, answerFailed, phoneNotUnlocked],
            fn: async ({ signal, emit, context, state: current }) => {
              const { asked } = context.get();
              if (asked === undefined) return;
              const { isMine } = current.payload;
              const done = await save(port, { asked, isMine }).catch(() => {
                return answerFailed.create({ isMine });
              });
              if (!signal.aborted) emit(done);
            },
          })
          /** The answer counts from here. Another new phone's question is put off, as after "Not now". */
          .on(answerSaved, {
            to: places,
            handler: (e, { context, state: current }) => {
              const { asked } = context.get();
              const { stand } = e.payload;
              // The next question waits to be opened: a second tap would else answer it too.
              const next = showing(stand, { asked: stand.questions[0], isLater: true });
              context.set(next.context);
              const isNo = !current.payload.isMine && asked !== undefined;
              const said =
                isNo && mayRemoveComputer(stand)
                  ? [saidNotMine.create({ computer: asked.computer })]
                  : [];
              return { state: next.state, emit: said };
            },
          })
          /** The sheet says so, with the way to try again. */
          .on(answerFailed, {
            to: [answerNotSaved],
            handler: (e) => ({ state: answerNotSaved.create(e.payload) }),
          })
          /** Nothing was answered: back to the question, as the backend said it last. */
          .on(phoneNotUnlocked, {
            to: places,
            handler: (_e, { context }) => {
              const { stand, asked } = context.get();
              const next = showing(stand, { asked, isLater: false });
              context.set(next.context);
              return { state: next.state };
            },
          })
          /** What the backend says meanwhile is kept for when nothing is answered. */
          .on(phonePlaceRead, {
            handler: (e, { context }) => {
              context.set({ ...context.get(), ...e.payload });
              return {};
            },
          });
      },
    });
  },
});
