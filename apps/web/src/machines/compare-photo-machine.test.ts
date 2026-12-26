import { expect, test, vi } from "vite-plus/test";
import type { ComparedPhoto, LoadOutcome } from "../compare-photo/load-pair";

vi.mock("../gateway", () => ({ gateway: {} }));
const { comparePhotoCommands, comparePhotoMachine } = await import("./compare-photo-machine");

const file = { bytes: 1, hasHdr: false, kind: "JPEG" as const };
const photo: ComparedPhoto = {
  original: { ...file, url: "data:original" },
  small: { ...file, url: "data:copy" },
};

function setup() {
  const actor = comparePhotoMachine.create();
  const answers: ((outcome: LoadOutcome) => void)[] = [];
  const port = {
    fromPhone: vi.fn(() => new Promise<LoadOutcome>((done) => answers.push(done))),
    fromFile: vi.fn(async (): Promise<LoadOutcome> => ({ kind: "loaded", photo })),
  };
  return { actor, answers, port, commands: comparePhotoCommands(actor, port) };
}

test("a second pick while the picker is open is ignored", async () => {
  const { answers, commands, port } = setup();
  const first = commands.pick();
  await commands.pick();
  answers[0]?.({ kind: "nothingPicked" });
  await first;
  expect(port.fromPhone).toHaveBeenCalledOnce();
});

test("picking another photo takes the first one off the page", async () => {
  const { actor, commands } = setup();
  await commands.pick(new File([], "a.jpg"));
  const first = actor.snapshot().context;
  void commands.pick();
  expect([first, actor.snapshot().context]).toEqual([
    { photo, isOriginalShown: false },
    { isOriginalShown: false },
  ]);
});

test("a photo that arrives after the page was left is not shown", async () => {
  const { actor, answers, commands } = setup();
  const picking = commands.pick();
  commands.leave();
  answers[0]?.({ kind: "loaded", photo });
  await picking;
  expect([actor.state.name, actor.snapshot().context]).toEqual([
    "noPhotoPicked",
    { isOriginalShown: false },
  ]);
});
