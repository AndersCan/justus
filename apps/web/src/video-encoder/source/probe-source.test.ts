import { expect, test } from "vite-plus/test";
import { probeSource } from "./probe-source";

const device = { canEncodeVideo: () => Promise.resolve(true) };

function refuse(): never {
  throw new DOMException("The file could not be read.", "NotReadableError");
}

/** A file that is stored online only, or that this app may not read: the browser refuses each read. */
class RefusedFile extends File {
  override slice(): Blob {
    return Object.assign(new Blob(), {
      arrayBuffer: () => Promise.resolve().then(refuse),
      stream: () => new ReadableStream({ pull: refuse }),
    });
  }
}

test("a file that the browser does not hand over is told apart from a broken one", async () => {
  const refused = new RefusedFile(["x".repeat(50)], "beach.mp4");
  const broken = new File(["x".repeat(50)], "broken.mp4");
  const answers = await Promise.all(
    [refused, broken].map((file) => probeSource({ id: "a", file }, device)),
  );
  expect(answers.map((answer) => ("error" in answer ? answer.error : "read"))).toEqual([
    "no-access",
    "unsupported-source",
  ]);
});
