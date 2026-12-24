/** The real worklet, ended by an error of the kind named by `end=<kind>`. Started by `uncaught-log.e2e.test.ts`. */
import fs from "bare-fs";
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

setTimeout(() => {
  const end = label("end");
  // The log file cannot be written: a file stands where its folder was.
  if (end === "unwritable") {
    fs.rmSync(label("cache"), { recursive: true, force: true });
    fs.writeFileSync(label("cache"), "");
  }
  if (end === "rejection") void Promise.resolve().then(failToOpenPhoto);
  else failToOpenPhoto();
}, 1_000);
