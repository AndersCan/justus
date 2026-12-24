/** What an error that nothing caught may say in the log: never its message, which can hold a name, a link, a key or a file name. */

/** Kinds of error and system codes, such as "TypeError" and "EMFILE". Any other word could be a name. */
const ERROR_NAME = /^[A-Za-z]{0,40}Error$/;
const ERROR_CODE = /^[A-Z][A-Z_]{1,40}$/;
const MAX_FRAMES = 8;
const MAX_STACK = 16_000;
/** One line of a stack: the function, when it has a name, and its place in a script. */
const FRAME =
  /^\s+at (?:(?:async )?([\w$.<>#[\] ]{1,80}) \()?[^()]*?([\w.-]{1,60}\.[cm]?[jt]s:\d+:\d+)\)?$/;

/** How the line begins; the log collector finds the last one by it. */
const APP_ENDED = "[justus] the app ended: ";

type Uncaught = "uncaughtException" | "unhandledRejection";

const LINE_STARTS: Record<Uncaught, string> = {
  uncaughtException: APP_ENDED,
  unhandledRejection: "[justus] the app went on after: ",
};
/** Different rejections logged in one run; more would push the other lines out. */
const MAX_REJECTIONS = 20;

interface Runtime {
  on(event: Uncaught, handler: (thrown: unknown) => void): void;
  off(event: Uncaught, handler: (thrown: unknown) => void): void;
}

function framesOf(error: Error): string[] {
  // The message comes first in a stack, and one with line breaks could pass for a frame.
  const stack = String(error.stack).replace(error.message, "").slice(0, MAX_STACK);
  const frames = stack.split("\n").flatMap((line) => {
    const frame = FRAME.exec(line);
    if (!frame) return [];
    const [, name, place] = frame;
    return [name ? `${name} ${place}` : place];
  });
  return frames.slice(0, MAX_FRAMES);
}

export function isAppEnded(entry: { source: string; message: string }): boolean {
  return entry.source === "backend" && entry.message.startsWith(APP_ENDED);
}

/** Never throws: Bare crashes when a listener for uncaught errors does, and reading a thrown thing can run its own code. */
export function uncaughtLine(event: Uncaught, thrown: unknown): string {
  const start = `${LINE_STARTS[event]}${event}`;
  try {
    return `${start} ${describeThrown(thrown)}`;
  } catch {
    return `${start} unreadable`;
  }
}

function describeThrown(thrown: unknown): string {
  if (!(thrown instanceof Error)) return typeof thrown;
  const { name } = thrown;
  const code = "code" in thrown ? thrown.code : undefined;
  const words: string[] = [];
  if (ERROR_NAME.test(name)) words.push(name);
  if (typeof code === "string" && ERROR_CODE.test(code)) words.push(code);
  return [...words, "at", framesOf(thrown).join(" < ")].join(" ");
}

/**
 * Logs what nothing caught; `write` must be done when it returns. After an exception the process ends as
 * it does without this: Bare goes on after an error that has a listener, so the listener goes first.
 * After a rejection the app goes on.
 */
export function logUncaught(runtime: Runtime, write: (line: string) => void): void {
  const rejections = new Set<string>();
  function record(line: string): void {
    try {
      write(line);
    } catch {
      // The error itself matters more than its line.
    }
  }
  function onException(thrown: unknown): void {
    runtime.off("uncaughtException", onException);
    record(uncaughtLine("uncaughtException", thrown));
    throw thrown;
  }
  /** WORKAROUND(#1629): Bare also reports a rejection that has a handler, when a connection closes in the same turn. */
  function onRejection(thrown: unknown): void {
    const line = uncaughtLine("unhandledRejection", thrown);
    if (rejections.has(line) || rejections.size >= MAX_REJECTIONS) return;
    rejections.add(line);
    record(line);
  }
  runtime.on("uncaughtException", onException);
  runtime.on("unhandledRejection", onRejection);
}
