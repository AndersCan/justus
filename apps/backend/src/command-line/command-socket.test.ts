import { expect, test } from "vite-plus/test";
import { answerCommand, openCommandSocket } from "./command-socket";
import type { CommandRequest, ExitCode } from "./commands";

type Listener = (chunk: { toString(): string }) => void;

function fakeConnection() {
  const listeners: Record<string, Listener[] | undefined> = {};
  const sent: string[] = [];
  const state = { isEnded: false, isDestroyed: false };
  return {
    sent,
    state,
    hear(chunk: string) {
      for (const listener of listeners.data ?? []) listener(chunk);
    },
    emit(event: "end" | "close") {
      for (const listener of listeners[event] ?? []) listener("");
    },
    on: (event: string, listener: Listener) => (listeners[event] ??= []).push(listener),
    write: (text: string) => sent.push(text),
    end(text?: string) {
      if (text !== undefined) sent.push(text);
      state.isEnded = true;
    },
    destroy: () => (state.isDestroyed = true),
  };
}

function setUp(run: (request: CommandRequest) => Promise<ExitCode>) {
  const connection = fakeConnection();
  const logged: unknown[] = [];
  answerCommand(connection, { run, log: (...line: unknown[]) => void logged.push(line) });
  return { ...connection, logged };
}

test("a question in pieces is answered line by line, then with the exit code", async () => {
  const asked: unknown[] = [];
  const { hear, sent, state } = setUp(({ args, isTerminal, program, client }) => {
    asked.push({ args, isTerminal, program });
    client.say('1 "photo"');
    client.say("");
    return Promise.resolve(0);
  });
  hear('{"args":["albums","--js');
  hear('on"],"isTerminal":true,"program":"bin/justus"}\n{"args":["pair"]}\n');
  await expect.poll(() => state.isEnded).toBe(true);
  expect(asked).toEqual([{ args: ["albums", "--json"], isTerminal: true, program: "bin/justus" }]);
  expect(sent).toEqual(['{"out":"1 \\"photo\\""}\n', '{"out":""}\n', '{"code":0}\n']);
});

test("a command that throws ends with 1 and a line, and is logged", async () => {
  const { hear, sent, logged } = setUp(() => Promise.reject(new Error("no album")));
  hear('{"args":["albums"]}\n');
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toBe('{"code":1}\n');
  expect(logged).toHaveLength(1);
});

test("whoever leaves is told of once, and gets nothing more", async () => {
  let gone = 0;
  let finish: (code: ExitCode) => void = () => {};
  const { hear, emit, sent, state } = setUp(({ client }) => {
    client.onGone(() => (gone += 1));
    return new Promise((resolve) => (finish = resolve));
  });
  hear('{"args":["pair"]}\n');
  emit("end");
  emit("close");
  finish(1);
  await Promise.resolve();
  expect([gone, sent, state.isEnded]).toEqual([1, [], true]);
});

test("what is no question closes the connection", () => {
  const strange = ["hello\n", "null\n", '{"args":"status"}\n', '{"args":[1]}\n', "x".repeat(5000)];
  for (const text of strange) {
    const { hear, state } = setUp(() => Promise.resolve(0));
    hear(text);
    expect({ text, ...state }).toMatchObject({ text, isDestroyed: true });
  }
});

test("the socket of a Justus that was killed is replaced, and only its user can open the new one", async () => {
  const done: unknown[] = [];
  const server = { on: () => {}, listen: (options: unknown) => done.push(options) };
  await openCommandSocket({
    paths: ["/data/command.sock", "/tmp/other.sock"],
    files: { rmSync: (path) => void done.push(path) },
    log: () => {},
    run: () => Promise.resolve(0),
    createServer: () => server,
  });
  expect(done).toEqual(["/data/command.sock", { path: "/data/command.sock", ownerOnly: true }]);
});

test("without a socket Justus goes on, and the log says why", async () => {
  const logged: unknown[] = [];
  const options = {
    files: { rmSync: () => {} },
    log: (...line: unknown[]) => void logged.push(line),
    run: () => Promise.resolve<ExitCode>(0),
    createServer: () => {
      throw new Error("no addon");
    },
  };
  await openCommandSocket({ ...options, paths: ["/data/command.sock"] });
  // 103 bytes at most, and an å is two.
  await openCommandSocket({ ...options, paths: ["å".repeat(60)] });
  expect(logged).toHaveLength(2);
});

test("a folder that cannot hold a socket gets it in the other place", async () => {
  const listening: unknown[] = [];
  function createServer() {
    let fail: (error: Error) => void = () => {};
    return {
      on(event: string, listener: (value: never) => void) {
        if (event === "error") fail = listener as (error: Error) => void;
      },
      listen(options: { path: string }) {
        if (options.path.startsWith("/usb/")) fail(new Error("operation not permitted"));
        else listening.push(options);
      },
    };
  }
  const options = {
    files: { rmSync: () => {} },
    log: () => {},
    run: () => Promise.resolve<ExitCode>(0),
    createServer,
  };
  await openCommandSocket({ ...options, paths: ["/usb/command.sock", "/tmp/a.sock"] });
  await openCommandSocket({ ...options, paths: ["å".repeat(60), "/tmp/b.sock"] });
  expect(listening).toEqual([
    { path: "/tmp/a.sock", ownerOnly: true },
    { path: "/tmp/b.sock", ownerOnly: true },
  ]);
});
