/** The real worklet, with an error of the kind named by `end=<kind>`. Started by `uncaught-log.e2e.test.ts`. */
import fs from "bare-fs";
// @ts-expect-error: it has no types
import UDX from "udx-native";
import "../../src/main.core.ts";

declare const Bare: { argv: string[] };

function label(name: string): string {
  return Bare.argv.find((word) => word.startsWith(`${name}=`))?.slice(name.length + 1) ?? "";
}

function failToOpenPhoto(): never {
  const error = new Error(
    "ENOENT: no file, open '/photos/Kari/beach.jpg'\n    at Kari (beach.jpg:1:2)",
  );
  throw Object.assign(error, { code: "ENOENT" });
}

/** Nothing is left uncaught here, but Bare says so: the stream closes before the handler reaches the inner promise. */
async function closeDuringHandledRejection(): Promise<void> {
  async function fail() {
    failToOpenPhoto();
  }
  async function passOn() {
    return fail();
  }
  const stream = new UDX().createStream(1);
  const handled = passOn().catch(() => console.log("handled"));
  stream.destroy();
  await handled;
}

setTimeout(() => {
  const end = label("end");
  // The log file cannot be written: a file stands where its folder was.
  if (end === "unwritable") {
    fs.rmSync(label("cache"), { recursive: true, force: true });
    fs.writeFileSync(label("cache"), "");
  }
  if (end === "rejection") void Promise.resolve().then(failToOpenPhoto);
  else if (end === "handled") void Promise.resolve().then(closeDuringHandledRejection);
  else failToOpenPhoto();
}, 1_000);
setTimeout(() => console.log("still running"), 2_000);
