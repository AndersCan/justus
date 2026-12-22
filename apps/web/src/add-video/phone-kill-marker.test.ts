import { DEVICE_PREF_MAX_LENGTH } from "@justus/core";
import { describe, expect, test } from "vite-plus/test";
import type { MarkedVideo } from "./kill-marker";
import { createPhoneKillMarker, MAX_NOTE_BYTES } from "./phone-kill-marker";
import { fakeAddVideo, madeCopy, phoneClip, settle } from "./testing-add-video";

/** The phone's file, which outlives the app, with saves that the test can hold back or fail. */
function fakePhone() {
  let note: string | undefined;
  let mode: "works" | "slow" | "full" | "unreadable" = "works";
  const saves: string[] = [];
  const held: (() => void)[] = [];
  return {
    saves,
    note: () => note,
    set(next: typeof mode) {
      mode = next;
    },
    /** Lets every held save end. */
    letGo() {
      mode = "works";
      for (const end of held.splice(0)) {
        end();
      }
    },
    /** The app starts: a new page, whose own storage is empty. */
    start: () =>
      createPhoneKillMarker({
        read: () =>
          mode === "unreadable" ? Promise.reject(new Error("no answer")) : Promise.resolve(note),
        async save(text) {
          saves.push(text);
          if (mode === "full") {
            throw new Error("no space");
          }
          if (mode === "slow") {
            await new Promise<void>((resolve) => held.push(resolve));
          }
          note = text;
        },
      }),
  };
}

function marked(id: string, changes: Partial<MarkedVideo> = {}): MarkedVideo {
  return { id, name: `${id}.mov`, folderId: "home", sha256: `sha-${id}`, ...changes };
}

describe("the phone app is closed while videos are added", () => {
  test("the next start names each video once", async () => {
    const phone = fakePhone();
    const first = fakeAddVideo({ marker: phone.start() });
    await first.pick("home", [phoneClip("a"), phoneClip("b")]);
    const next = fakeAddVideo({ marker: phone.start() });
    await settle();
    const later = fakeAddVideo({ marker: phone.start() });
    await settle();
    expect([next.lines(), later.lines()]).toEqual([
      ["a notAdded closedWhileAdding", "b notAdded closedWhileAdding"],
      [],
    ]);
  });

  test("nothing is shrunk before the phone has the note", async () => {
    const phone = fakePhone();
    const fake = fakeAddVideo({ marker: phone.start() });
    phone.set("slow");
    await fake.pick("home", [phoneClip("a")]);
    expect([phone.saves.length, fake.events]).toEqual([1, []]);
    phone.letGo();
    await settle();
    expect([phone.note()?.includes("a.mov"), fake.events]).toEqual([true, ["shrink a 720"]]);
  });

  test("the save is named in the note before it begins, so the next start can stop it", async () => {
    const phone = fakePhone();
    const first = fakeAddVideo({ marker: phone.start() });
    await first.pick("home", [phoneClip("a")]);
    phone.set("slow");
    first.lastShrink().answer(madeCopy("a"));
    await settle();
    expect(first.events).toEqual(["shrink a 720"]);
    phone.letGo();
    await settle();
    expect(first.events.at(-1)).toBe("save a default to home");
    const next = fakeAddVideo({ marker: phone.start() });
    await settle();
    expect(next.events).toEqual(["cancel job-1"]);
  });

  test("a phone that cannot keep the note still adds the video", async () => {
    const phone = fakePhone();
    phone.set("full");
    const fake = fakeAddVideo({ marker: phone.start() });
    await fake.pick("home", [phoneClip("a")]);
    await fake.finishOne();
    expect(fake.events).toContain("save a default to home");
  });

  test("an unreadable note names nothing, and the next video is kept", async () => {
    const phone = fakePhone();
    phone.set("unreadable");
    const fake = fakeAddVideo({ marker: phone.start() });
    phone.set("works");
    await fake.pick("home", [phoneClip("a")]);
    expect([fake.lines(), phone.note()?.includes("a.mov")]).toEqual([["a shrinking"], true]);
  });

  test("nothing is remembered of videos that have ended", async () => {
    const phone = fakePhone();
    const fake = fakeAddVideo({ marker: phone.start() });
    await fake.pick("home", [phoneClip("a")]);
    await fake.finishOne();
    expect(phone.note()).toBe("");
  });

  test("videos of a start that could not read the albums stay next to the new ones", async () => {
    const phone = fakePhone();
    await phone.start().write([marked("old")]);
    const unsure = fakeAddVideo({ marker: phone.start(), albums: "unreadable" });
    await unsure.pick("home", [phoneClip("new")]);
    const next = fakeAddVideo({ marker: phone.start() });
    await settle();
    expect(next.lines()).toEqual([
      "old notAdded closedWhileAdding",
      "new notAdded closedWhileAdding",
    ]);
  });
});

test("progress of a video writes nothing", async () => {
  const phone = fakePhone();
  const fake = fakeAddVideo({ marker: phone.start() });
  await fake.pick("home", [phoneClip("a")]);
  const before = phone.saves.length;
  fake.report({ id: "a", percent: 40 });
  await settle();
  expect(phone.saves.length).toBe(before);
});

test("a long queue leaves room for the phone's other choices, and names its first videos", async () => {
  const phone = fakePhone();
  const name = "夏".repeat(200);
  await phone.start().write(Array.from({ length: 100 }, (_, i) => marked(`v${i}`, { name })));
  const note = phone.note() ?? "";
  expect(new TextEncoder().encode(note).length).toBeLessThanOrEqual(MAX_NOTE_BYTES);
  // All choices are read in one message, whose header holds 65,535 bytes.
  const values = { "profile-picture": "x".repeat(DEVICE_PREF_MAX_LENGTH), "adding-video": note };
  expect(new TextEncoder().encode(JSON.stringify(values)).length).toBeLessThan(64_000);
  const named: MarkedVideo[] = [];
  await phone.start().reportClosed((videos) => Promise.resolve(void named.push(...videos)));
  expect(named[0]?.id).toBe("v0");
});
