import { expect, test, vi } from "vite-plus/test";
import type { ProfilePictures } from "@justus/core";

vi.mock("../gateway", () => ({ gateway: {} }));
const { picturesCommands, picturesMachine } = await import("./pictures-machine");

const BEN: ProfilePictures = {
  own: "http://localhost/own.jpg",
  people: [
    { identity: "ben", keys: ["ben-trip", "ben-home"], picture: "http://localhost/ben.jpg" },
  ],
};
const FAILED = [new Error("no answer"), null];

function setup() {
  const actor = picturesMachine.create();
  const port = { pictures: vi.fn(), setPicture: vi.fn() };
  const commands = picturesCommands(actor, { port: port as never });
  return { port, commands, held: () => actor.snapshot().context };
}

test("a person's picture is found by each of their member keys and by identity", async () => {
  const { port, commands, held } = setup();
  port.pictures.mockResolvedValue([null, BEN]);
  await commands.load();
  const picture = "http://localhost/ben.jpg";
  expect(held()).toEqual({
    own: "http://localhost/own.jpg",
    byKey: { "ben-trip": picture, "ben-home": picture },
    byIdentity: { ben: picture },
  });
});

test("a failed read keeps what is held", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { port, commands, held } = setup();
  port.pictures.mockResolvedValueOnce([null, BEN]).mockResolvedValueOnce(FAILED);
  await commands.load();
  await commands.load();
  expect(held().own).toBe("http://localhost/own.jpg");
});

test("a slow older answer does not replace a newer one", async () => {
  const { port, commands, held } = setup();
  let answerFirst: (answer: unknown) => void = () => {};
  port.pictures
    .mockReturnValueOnce(new Promise((resolve) => (answerFirst = resolve)))
    .mockResolvedValueOnce([null, { people: [] }]);
  const first = commands.load();
  await commands.load();
  answerFirst([null, BEN]);
  await first;
  expect(held()).toEqual({ byKey: {}, byIdentity: {} });
});

test("the own picture changes only once it was saved", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { port, commands, held } = setup();
  port.setPicture.mockResolvedValueOnce(FAILED).mockResolvedValue([null, {}]);
  expect(await commands.setOwn("data:one")).toBe(false);
  expect(held().own).toBeUndefined();
  expect(await commands.setOwn("data:two")).toBe(true);
  expect(held().own).toBe("data:two");
  expect(await commands.setOwn()).toBe(true);
  expect(held().own).toBeUndefined();
});
