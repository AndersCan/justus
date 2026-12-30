/**
 * The socket the `justus` command talks to: one question and its answer per connection. The question is one
 * line, `{"args":["status"],"isTerminal":true,"program":"justus"}`; the answer is `{"out":"…"}` for each line to print, then
 * `{"code":0}`. Only the user whose Justus this is can open it.
 */
import type { Files } from "../ports/files";
import type { P2pLog } from "../p2p-log";
import type { CommandClient, CommandRequest, ExitCode, RunCommand } from "./commands";

const LONGEST_REQUEST = 4096;
/** The shortest limit of the systems Justus runs on (macOS: 104 with the closing zero). */
const LONGEST_PATH_BYTES = 103;

export interface CommandConnection {
  on(event: "data", listener: (chunk: { toString(): string }) => void): unknown;
  on(event: "end" | "close" | "error", listener: () => void): unknown;
  write(text: string): unknown;
  end(text?: string): unknown;
  destroy(): unknown;
}

function readRequest(line: string): Omit<CommandRequest, "client"> | undefined {
  try {
    const parsed: unknown = JSON.parse(line);
    const isObject = typeof parsed === "object" && parsed !== null;
    if (!isObject || !("args" in parsed)) return undefined;
    const { args } = parsed;
    const areWords = Array.isArray(args) && args.every((each) => typeof each === "string");
    const isTerminal = "isTerminal" in parsed && parsed.isTerminal === true;
    const isNamed = "program" in parsed && typeof parsed.program === "string";
    const program = isNamed ? String(parsed.program) : "justus";
    return areWords ? { args, isTerminal, program } : undefined;
  } catch {
    return undefined;
  }
}

interface AnswerOptions {
  run: RunCommand;
  log: P2pLog;
}

/** Answers the one question of a connection. */
export function answerCommand(connection: CommandConnection, options: AnswerOptions): void {
  const { run, log } = options;
  const goneListeners: (() => void)[] = [];
  let isGone = false;
  let isAsked = false;
  let received = "";

  function gone(): void {
    if (isGone) return;
    isGone = true;
    for (const listener of goneListeners) listener();
  }

  const client: CommandClient = {
    say(line) {
      const out = JSON.stringify({ out: line });
      if (!isGone) connection.write(`${out}\n`);
    },
    onGone(listener) {
      if (isGone) listener();
      else goneListeners.push(listener);
    },
  };

  async function answer(line: string): Promise<void> {
    const request = readRequest(line);
    if (request === undefined) {
      connection.destroy();
      return;
    }
    const [error, code] = await run({ ...request, client }).then(
      (exitCode): [undefined, ExitCode] => [undefined, exitCode],
      (thrown: unknown): [string, ExitCode] => [String(thrown), 1],
    );
    if (error !== undefined) {
      log("error", { where: "commandLine", err: error });
      client.say("Couldn't answer. Try again.");
    }
    const end = JSON.stringify({ code });
    if (!isGone) connection.end(`${end}\n`);
  }

  connection.on("data", (chunk) => {
    if (isAsked) return;
    // Commands are plain letters: no character is cut in two.
    received += chunk.toString();
    const end = received.indexOf("\n");
    if (end >= 0) {
      isAsked = true;
      void answer(received.slice(0, end));
    } else if (received.length > LONGEST_REQUEST) {
      isAsked = true;
      connection.destroy();
    }
  });
  connection.on("end", () => {
    gone();
    connection.end();
  });
  connection.on("close", gone);
  connection.on("error", gone);
}

interface CommandServer {
  on(event: "connection", listener: (connection: CommandConnection) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  listen(options: { path: string; ownerOnly: boolean }): unknown;
}

export interface CommandSocketOptions extends AnswerOptions {
  /** The first of them that can hold a socket is the one: not every disk can, and a path can be too long. */
  paths: readonly string[];
  files: Pick<Files, "rmSync">;
  /** Given by tests. */
  createServer?: () => CommandServer;
}

// A native addon: loaded late, so that this file can be imported under Node.
async function barePipeServer(): Promise<() => CommandServer> {
  const pipe = (await import("bare-pipe")) as unknown as {
    default: { createServer(): CommandServer };
  };
  return () => pipe.default.createServer();
}

interface ListenOptions {
  paths: readonly string[];
  createServer: () => CommandServer;
}

/** Listens for as long as Justus runs. Without it Justus works, only the command does not. */
export async function openCommandSocket(options: CommandSocketOptions): Promise<void> {
  const { files, log } = options;

  function logFailed(error: unknown): void {
    log("error", { where: "commandLine.listen", err: String(error) });
  }

  function listenAt(listenOptions: ListenOptions): void {
    const { paths, createServer } = listenOptions;
    const [path, ...others] = paths;
    if (path === undefined) return;
    let isFailed = false;
    function failed(error: unknown): void {
      logFailed(error);
      if (isFailed) return;
      isFailed = true;
      listenAt({ paths: others, createServer });
    }
    try {
      if (Buffer.byteLength(path) > LONGEST_PATH_BYTES) {
        failed("the path of the folder is too long for a socket");
        return;
      }
      const server = createServer();
      server.on("connection", (connection) => answerCommand(connection, options));
      server.on("error", failed);
      // A Justus that was killed leaves it, and only one can have the folder open.
      files.rmSync(path, { force: true });
      server.listen({ path, ownerOnly: true });
    } catch (error: unknown) {
      failed(error);
    }
  }

  try {
    const createServer = options.createServer ?? (await barePipeServer());
    listenAt({ paths: options.paths, createServer });
  } catch (error: unknown) {
    logFailed(error);
  }
}
