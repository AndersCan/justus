import { recordRuns } from "@mantaq/inspect/record";
import { expect, test } from "vite-plus/test";
import { copyPhotosMachine, type CopyPhotosPort } from "./copy-photos-machine";

const make = recordRuns(copyPhotosMachine);

const start = {
  type: "START_COPY" as const,
  payload: { fromFolderId: "hytta", ids: ["lake", "fire", "boat"] },
};
const toFamily = { type: "COPY_TO", payload: { folderId: "family", name: "Family" } } as const;

const withVideo = { ...start, payload: { ...start.payload, videoIds: ["fire"] } };

interface PortScene {
  /** What Maya picks, when not her three photos. */
  start?: typeof start;
  /** Photos the Family album has already. */
  there?: string[];
  /** Photos that cannot be copied. */
  broken?: string[];
}

function started(scene: PortScene = {}) {
  const asked: string[] = [];
  const port: CopyPhotosPort = {
    copyPhoto(options) {
      const { id, from, to } = options;
      asked.push(`${id}: ${from} to ${to}`);
      if (scene.broken?.includes(id)) return Promise.reject(new Error("no small copy"));
      return Promise.resolve({ copied: !scene.there?.includes(id) });
    },
  };
  const actor = make.create({ port });
  const said: unknown[] = [];
  actor.on("output", { fn: (output) => "payload" in output && said.push(output.payload) });
  actor.send(scene.start ?? start);
  return { actor, asked, said };
}

test("Maya copies her three photos from Hytta to Family", async () => {
  const { actor, asked, said } = started();
  actor.send(toFamily);
  await actor.settled();
  expect(asked).toEqual([
    "lake: hytta to family",
    "fire: hytta to family",
    "boat: hytta to family",
  ]);
  expect(said).toEqual([
    { name: "Family", copied: 3, copiedVideos: 0, alreadyThere: 0, videosThere: 0, failures: [] },
  ]);
  expect(actor.state.name).toBe("notCopying");
});

test("One photo is in Family already, and only the other two are copied", async () => {
  const { actor, said } = started({ there: ["fire"] });
  actor.send(toFamily);
  await actor.settled();
  expect(said).toEqual([
    { name: "Family", copied: 2, copiedVideos: 0, alreadyThere: 1, videosThere: 0, failures: [] },
  ]);
});

test("Maya copies a photo and a video, and the app can say which was which", async () => {
  const { actor, said } = started({ start: withVideo, there: ["lake"] });
  actor.send(toFamily);
  await actor.settled();
  expect(said).toEqual([
    { name: "Family", copied: 2, copiedVideos: 1, alreadyThere: 1, videosThere: 0, failures: [] },
  ]);
});

test("One photo cannot be copied, and the others still are", async () => {
  const { actor, said } = started({ broken: ["lake"] });
  actor.send(toFamily);
  await actor.settled();
  expect(said).toEqual([
    {
      name: "Family",
      copied: 2,
      copiedVideos: 0,
      alreadyThere: 0,
      videosThere: 0,
      failures: [{ message: "no small copy", isVideo: false }],
    },
  ]);
});

test("Maya stops the copying: the photo on its way is counted, and the others stay out", async () => {
  const { actor, asked, said } = started();
  actor.send(toFamily);
  actor.send({ type: "CANCEL" });
  await actor.settled();
  expect(asked).toEqual(["lake: hytta to family"]);
  expect(said).toEqual([
    { name: "Family", copied: 1, copiedVideos: 0, alreadyThere: 0, videosThere: 0, failures: [] },
  ]);
  expect(actor.state.name).toBe("notCopying");
});

test("Maya copies again while the stopped photo is still on its way, and is told to wait", async () => {
  const { actor, asked, said } = started();
  actor.send(toFamily);
  actor.send({ type: "CANCEL" });
  actor.send(start);
  expect(said).toEqual([{ name: "Family" }]);
  await actor.settled();
  expect(asked).toEqual(["lake: hytta to family"]);
  expect(said).toHaveLength(2);
  expect(actor.state.name).toBe("notCopying");
});

test("Maya changes her mind and nothing is copied", async () => {
  const { actor, asked, said } = started();
  actor.send({ type: "CANCEL" });
  await actor.settled();
  expect([...asked, ...said]).toEqual([]);
  expect(actor.state.name).toBe("notCopying");
});
