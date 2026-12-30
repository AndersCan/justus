import { describe, expect, it, vi } from "vite-plus/test";
import type { Photo } from "@justus/core";
import { MOST_ASKING_MS, MOST_PICTURES_ASKED, pickCardPhoto } from "./pick-card-photo";

/**
 * UNDECIDED: two photos share a `<member.key>:<id>` key: which wins.
 * UNDECIDED: `thumbUrl: ""`: is an empty string "with a thumbUrl".
 * UNDECIDED: `isPictureHere` throws synchronously: does "never rejects" cover it.
 * UNDECIDED: the object `isPictureHere` gets: the same as in `photos`, or a copy.
 */

type Answer = boolean | "reject";

/** A handwritten `isPictureHere`: records the ids it is asked for, answers from `answers` (default no). */
function pictureChecks(answers: Partial<Record<string, Answer>> = {}) {
  const asked: string[] = [];
  let open = 0;
  let mostOpen = 0;
  return {
    asked,
    mostOpen: () => mostOpen,
    isPictureHere(askedPhoto: Photo): Promise<boolean> {
      asked.push(askedPhoto.id);
      open += 1;
      mostOpen = Math.max(mostOpen, open);
      return Promise.resolve().then(() => {
        open -= 1;
        const answer = answers[askedPhoto.id] ?? false;
        if (answer === "reject") throw new Error("drive offline");
        return answer;
      });
    },
  };
}

const ANA = { key: "ana", name: "Ana" };
const BEN = { key: "ben", name: "Ben" };
const VIDEO: Photo["video"] = JSON.parse(
  '{"codec":"h264","seconds":12.4,"width":1920,"height":1080}',
);
const ORIGINAL: Photo["original"] = JSON.parse('{"mime":"image/heic","size":4812003}');

function thumb(id: string): string {
  return `http://127.0.0.1:8080/thumb/${id}`;
}

function photo(id: string, over: Partial<Photo> = {}): Photo {
  return {
    id,
    url: `http://127.0.0.1:8080/full/${id}`,
    name: `IMG_${id}.JPG`,
    mime: "image/jpeg",
    size: 3_412_880,
    addedAt: 1_767_052_800_000,
    member: BEN,
    ...over,
  };
}

/** Somebody else's photo, with a thumbUrl. */
function theirs(id: string): Photo {
  return photo(id, { thumbUrl: thumb(id) });
}

/** Somebody else's photo without a thumbUrl. */
function theirsNoThumb(id: string): Photo {
  return photo(id);
}

/** A photo this device added. */
function mine(id: string, over: Partial<Photo> = {}): Photo {
  return photo(id, { member: ANA, mine: true, ...over });
}

function runId(position: number): string {
  const padded = String(position).padStart(2, "0");
  return `run-${padded}`;
}

function runIds(count: number): string[] {
  return Array.from({ length: count }, (_, index) => runId(index + 1));
}

function run(count: number): Photo[] {
  return runIds(count).map((id) => theirs(id));
}

describe("pickCardPhoto", () => {
  describe("order of the photos it looks at", () => {
    it("looks at the photo that marked names before the others", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy"), theirs("Zc9w1Lhe")];
      const pictures = pictureChecks({ k7Qd2sVa: true, Pm4rT8xy: true, Zc9w1Lhe: true });
      const picked = await pickCardPhoto(photos, {
        marked: "ben:Zc9w1Lhe",
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[2]);
      expect(pictures.asked).toEqual(["Zc9w1Lhe"]);
    });

    it("looks at the other photos in the order given when marked is unset", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy"), theirs("Zc9w1Lhe")];
      const pictures = pictureChecks({ Pm4rT8xy: true, Zc9w1Lhe: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
    });

    it("a marked key that names none of the photos changes nothing", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy"), theirs("Zc9w1Lhe")];
      const pictures = pictureChecks({ Pm4rT8xy: true, Zc9w1Lhe: true });
      const picked = await pickCardPhoto(photos, {
        marked: "ben:nope0000",
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
    });

    it("compares the marked key exactly, so a different case names none of the photos", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy"), theirs("Zc9w1Lhe")];
      const pictures = pictureChecks({ Pm4rT8xy: true, Zc9w1Lhe: true });
      const picked = await pickCardPhoto(photos, {
        marked: "Ben:Zc9w1Lhe",
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
    });
  });

  describe("the first one that is yes wins", () => {
    it("a mine photo with a thumbUrl is yes, and isPictureHere is not asked", async () => {
      const photos = [mine("Hn5vB3gu", { thumbUrl: thumb("Hn5vB3gu") }), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[0]);
      expect(pictures.asked).toEqual([]);
    });

    it("a mine photo with a thumbUrl is yes even when it has a video", async () => {
      const photos = [
        mine("Hn5vB3gu", { thumbUrl: thumb("Hn5vB3gu"), video: VIDEO }),
        theirs("Pm4rT8xy"),
      ];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[0]);
      expect(pictures.asked).toEqual([]);
    });

    it("a mine photo without a thumbUrl is yes when it has neither video nor original, and is not asked", async () => {
      const photos = [mine("Hn5vB3gu"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[0]);
      expect(pictures.asked).toEqual([]);
    });

    it("a mine photo without a thumbUrl is no when it has a video, and isPictureHere is not asked", async () => {
      const photos = [mine("Hn5vB3gu", { video: VIDEO }), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["Pm4rT8xy"]);
    });

    it("a mine photo without a thumbUrl is no when it has an original, and isPictureHere is not asked", async () => {
      const photos = [mine("Hn5vB3gu", { original: ORIGINAL }), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["Pm4rT8xy"]);
    });

    it("a somebody else's photo with a thumbUrl is what isPictureHere says", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ k7Qd2sVa: true, Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[0]);
      expect(pictures.asked).toEqual(["k7Qd2sVa"]);
    });

    it("a somebody else's photo with a thumbUrl is no when isPictureHere says it is not here", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
    });

    it("a rejection from isPictureHere means no for a somebody else's photo with a thumbUrl", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ k7Qd2sVa: "reject", Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
    });

    it("a somebody else's photo without a thumbUrl is no, and isPictureHere is not asked", async () => {
      const photos = [theirsNoThumb("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ k7Qd2sVa: true, Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
      expect(pictures.asked).toEqual(["Pm4rT8xy"]);
    });

    it("the first one that is yes wins, and no photo after it is looked at", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ k7Qd2sVa: true, Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[0]);
      expect(pictures.asked).toEqual(["k7Qd2sVa"]);
    });
  });

  describe("isPictureHere is asked", () => {
    it("for one photo at a time", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy"), theirs("Zc9w1Lhe")];
      const pictures = pictureChecks();
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBeUndefined();
      expect(pictures.mostOpen()).toBe(1);
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy", "Zc9w1Lhe"]);
    });

    it("at most MOST_PICTURES_ASKED times, so the photo at the last of those asks can win", async () => {
      const photos = run(MOST_PICTURES_ASKED);
      const pictures = pictureChecks({ [runId(MOST_PICTURES_ASKED)]: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[MOST_PICTURES_ASKED - 1]);
      expect(pictures.asked).toEqual(runIds(MOST_PICTURES_ASKED));
    });

    it("after MOST_PICTURES_ASKED asks, every photo that would need one counts as no", async () => {
      const photos = run(MOST_PICTURES_ASKED + 1);
      const pictures = pictureChecks({ [runId(MOST_PICTURES_ASKED + 1)]: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBeUndefined();
      expect(pictures.asked).toEqual(runIds(MOST_PICTURES_ASKED));
    });

    it("after MOST_PICTURES_ASKED asks, one of mine further on can still win", async () => {
      const photos = [
        ...run(MOST_PICTURES_ASKED),
        theirs("Zc9w1Lhe"),
        mine("Hn5vB3gu", { thumbUrl: thumb("Hn5vB3gu") }),
      ];
      const pictures = pictureChecks({ Zc9w1Lhe: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[MOST_PICTURES_ASKED + 1]);
      expect(pictures.asked).toEqual(runIds(MOST_PICTURES_ASKED));
    });

    it("a photo without a thumbUrl does not use up one of the MOST_PICTURES_ASKED asks", async () => {
      const photos = [theirsNoThumb("k7Qd2sVa"), ...run(MOST_PICTURES_ASKED)];
      const pictures = pictureChecks({ [runId(MOST_PICTURES_ASKED)]: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[MOST_PICTURES_ASKED]);
      expect(pictures.asked).toEqual(runIds(MOST_PICTURES_ASKED));
    });
  });

  describe("the time all the asking may take", () => {
    it("ends the wait for an answer that never comes, and one of mine further on can still win", async () => {
      vi.useFakeTimers();
      try {
        const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy"), mine("Hn5vB3gu")];
        const asked: string[] = [];
        const picking = pickCardPhoto(photos, {
          marked: undefined,
          isPictureHere({ id }) {
            asked.push(id);
            return new Promise(() => {});
          },
        });
        await vi.advanceTimersByTimeAsync(MOST_ASKING_MS);
        expect(await picking).toBe(photos[2]);
        expect(asked).toEqual(["k7Qd2sVa"]);
      } finally {
        vi.useRealTimers();
      }
    });

    it("is one limit for all the asks together, and asks for no more photos after it", async () => {
      vi.useFakeTimers();
      try {
        const asked: string[] = [];
        const picking = pickCardPhoto(run(MOST_PICTURES_ASKED), {
          marked: undefined,
          async isPictureHere({ id }) {
            asked.push(id);
            await new Promise((resolve) => setTimeout(resolve, MOST_ASKING_MS * 0.4));
            return false;
          },
        });
        await vi.advanceTimersByTimeAsync(MOST_ASKING_MS);
        expect(await picking).toBeUndefined();
        expect(asked).toEqual(runIds(3));
      } finally {
        vi.useRealTimers();
      }
    });

    it("leaves no timer running after the pick", async () => {
      vi.useFakeTimers();
      try {
        const photos = [theirs("k7Qd2sVa")];
        const { isPictureHere } = pictureChecks({ k7Qd2sVa: true });
        expect(await pickCardPhoto(photos, { marked: undefined, isPictureHere })).toBe(photos[0]);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("the result", () => {
    it("returns the same object as in photos", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ Pm4rT8xy: true });
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBe(photos[1]);
    });

    it("changes nothing in photos", async () => {
      const photos = [theirsNoThumb("k7Qd2sVa"), theirs("Pm4rT8xy"), mine("Hn5vB3gu")];
      const snapshot = structuredClone(photos);
      const pictures = pictureChecks({ Pm4rT8xy: true });
      await pickCardPhoto(photos, {
        marked: "ben:Pm4rT8xy",
        isPictureHere: pictures.isPictureHere,
      });
      expect(photos).toEqual(snapshot);
    });

    it("returns undefined when none of the photos wins", async () => {
      const photos = [
        theirs("k7Qd2sVa"),
        theirsNoThumb("Pm4rT8xy"),
        mine("Zc9w1Lhe", { video: VIDEO }),
      ];
      const pictures = pictureChecks();
      const picked = await pickCardPhoto(photos, {
        marked: undefined,
        isPictureHere: pictures.isPictureHere,
      });
      expect(picked).toBeUndefined();
      expect(pictures.asked).toEqual(["k7Qd2sVa"]);
    });
  });

  describe("never rejects", () => {
    it("resolves to undefined when isPictureHere rejects for every photo it is asked about", async () => {
      const photos = [theirs("k7Qd2sVa"), theirs("Pm4rT8xy")];
      const pictures = pictureChecks({ k7Qd2sVa: "reject", Pm4rT8xy: "reject" });
      await expect(
        pickCardPhoto(photos, { marked: undefined, isPictureHere: pictures.isPictureHere }),
      ).resolves.toBeUndefined();
      expect(pictures.asked).toEqual(["k7Qd2sVa", "Pm4rT8xy"]);
    });
  });
});
