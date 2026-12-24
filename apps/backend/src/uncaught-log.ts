/** What the worklet's last error may say in the log: never its message, which can hold a name, a link, a key or a file name. */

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

export function uncaughtLine(event: Uncaught, thrown: unknown): string {
  const start = `${APP_ENDED}${event}`;
  if (!(thrown instanceof Error)) return `${start} ${typeof thrown}`;
  const { name } = thrown;
  const code = "code" in thrown ? thrown.code : undefined;
  const words = [start];
  if (ERROR_NAME.test(name)) words.push(name);
  if (typeof code === "string" && ERROR_CODE.test(code)) words.push(code);
  return [...words, "at", framesOf(thrown).join(" < ")].join(" ");
}

/**
 * Logs what is about to end the process, then lets it end the way it does without this. Bare goes on
 * after an error that has a listener, so the listeners go first and the error is raised once more.
 * `write` must be done when it returns.
 */
export function logUncaught(runtime: Runtime, write: (line: string) => void): void {
  function record(event: Uncaught, thrown: unknown): void {
    runtime.off("uncaughtException", onException);
    runtime.off("unhandledRejection", onRejection);
    try {
      write(uncaughtLine(event, thrown));
    } catch {
      // The error itself matters more than its line.
    }
  }
  function onException(thrown: unknown): void {
    record("uncaughtException", thrown);
    throw thrown;
  }
  function onRejection(thrown: unknown): void {
    record("unhandledRejection", thrown);
    // Thrown from here, it would end Bare with a segmentation fault.
    void Promise.reject(thrown);
  }
  runtime.on("uncaughtException", onException);
  runtime.on("unhandledRejection", onRejection);
}
