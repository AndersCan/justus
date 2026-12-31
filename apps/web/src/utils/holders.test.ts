import { describe, expect, it } from "vite-plus/test";
import type { InAlbumHolders, Photo, PhotoHolders } from "@justus/core";
import { copy } from "../copy/copy";
import type { AlbumOnComputer } from "../machines/own-computer/album-on-computer";
import {
  deleteDetail,
  deletedMessage,
  holdersNote,
  holdersSheetRows,
  leaverHolders,
  lacksFullPhoto,
  memberKeeps,
  onNoOtherPhone,
  sendingWords,
  videoDeleteDetail,
  videoElsewhere,
} from "./holders";

const m = (name: string) => ({ key: name, name, connected: true });
const NOW = 1_000_000;
const w = (name: string, connected = true) => ({ key: name, name, connected });
const h = (p: Partial<PhotoHolders>): PhotoHolders => ({
  kind: "inAlbum",
  here: true,
  previewHere: false,
  others: [],
  quiet: [],
  unsure: [],
  waiting: [],
  previews: [],
  former: [],
  left: [],
  ...p,
});

const video = { codec: "h264", durationMs: 1, width: 1, height: 1, quality: "default" } as const;

describe("holdersNote", () => {
  it("says it can't tell while nobody is known", () => {
    expect(holdersNote({ holders: undefined })).toBe("Can't tell who has this photo yet");
    expect(holdersNote({ holders: undefined, video })).toBe("Can't tell who has this video yet");
  });

  it("says when only this phone has it, and nothing over a list", () => {
    const listed: Partial<PhotoHolders>[] = [
      { here: false },
      { others: [m("Ben")] },
      { waiting: [w("Ben")] },
      { unsure: [m("Ben")] },
      { former: ["Ben"] },
      { left: ["Ben"] },
    ];
    expect(holdersNote({ holders: h({}) })).toBe("Only on your phone");
    expect(listed.map((holders) => holdersNote({ holders: h(holders) }))).toEqual(
      listed.map(() => undefined),
    );
  });

  it("says nothing on a removed phone: its list and note do", () => {
    for (const here of [true, false]) {
      expect(holdersNote({ holders: { kind: "removed", here } })).toBeUndefined();
      expect(holdersNote({ holders: { kind: "removed", here }, video })).toBeUndefined();
    }
  });
});

interface ComputerWithOptions {
  kind: AlbumOnComputer["kind"];
  photosLeft?: number;
  readTo?: number;
  hadAll?: boolean;
  isOnline?: boolean;
  isNow?: boolean;
}

function computerWith(name: string, options: ComputerWithOptions): AlbumOnComputer {
  return {
    computer: { identity: name, name, isOnline: options.isOnline ?? true },
    kind: options.kind,
    photosLeft: options.photosLeft ?? 0,
    notKept: 0,
    readTo: options.readTo,
    hadAll: options.hadAll,
    isNow: options.isNow,
  };
}

describe("holdersNote when only you have it", () => {
  const phoneOnly = { holders: h({}) };
  function home(kind: ComputerWithOptions["kind"]) {
    return [computerWith("Home Mac", { kind, photosLeft: kind === "left" ? 12 : 0 })];
  }

  it("names the computers that have the whole album", () => {
    const two = [computerWith("Home Mac", { kind: "has" }), computerWith("Study", { kind: "has" })];
    expect(holdersNote(phoneOnly, { hasComputer: true, onComputers: home("has") })).toBe(
      "On your phone and Home Mac",
    );
    expect(holdersNote(phoneOnly, { hasComputer: true, onComputers: two })).toBe(
      "On your phone, Home Mac and Study",
    );
  });

  it("says of a photo you added what the last count says of that one", () => {
    const old = { ...phoneOnly, mine: true, driveVersion: 1 };
    const added = { ...old, driveVersion: 2 };
    const others = { ...old, mine: undefined };
    const left = { kind: "left", photosLeft: 2, readTo: 1, hadAll: true } as const;
    const off = [computerWith("Home Mac", { ...left, isOnline: false, isNow: false })];
    const back = [computerWith("Home Mac", { ...left, isNow: false })];
    const on = [computerWith("Home Mac", { ...left, isNow: true })];
    const words = [
      holdersNote(old, { hasComputer: true, onComputers: off }),
      holdersNote(old, { hasComputer: true, onComputers: on }),
      holdersNote(added, { hasComputer: true, onComputers: off }),
      holdersNote(added, { hasComputer: true, onComputers: on }),
      holdersNote(others, { hasComputer: true, onComputers: off }),
      holdersNote(old, { hasComputer: true, onComputers: back }),
    ];
    expect(words).toEqual([
      "On your phone. Home Mac had it when last connected.",
      "On your phone and Home Mac",
      "On your phone. Not on Home Mac yet.",
      "On your phone. Not on Home Mac yet.",
      "On your phone",
      "On your phone",
    ]);
  });

  it("names no computer for a photo you added when the count has no readTo", () => {
    const mine = { ...phoneOnly, mine: true, driveVersion: 1 };
    expect(holdersNote(mine, { hasComputer: true, onComputers: home("had") })).toBe(
      "On your phone",
    );
  });

  it("asks to update a connected computer whose count has no readTo", () => {
    const old = [computerWith("Home Mac", { kind: "needsUpdate", isNow: true })];
    expect(holdersNote(phoneOnly, { hasComputer: true, onComputers: old })).toBe(
      "On your phone. To see if Home Mac has it, update Justus there.",
    );
  });

  it("says only the phone for a computer that is unread", () => {
    expect(holdersNote(phoneOnly, { hasComputer: true, onComputers: home("unread") })).toBe(
      "On your phone",
    );
  });

  it("says only on the phone with no computer", () => {
    expect(holdersNote(phoneOnly)).toBe("Only on your phone");
  });
});

describe("holdersNote with others in the album and a computer of yours", () => {
  const withBen = { holders: h({ others: [m("Ben")] }) };

  it("names the computers that have it", () => {
    const has = [computerWith("Home Mac", { kind: "has" })];
    expect(holdersNote(withBen, { hasComputer: true, onComputers: has })).toBe("On Home Mac");
  });

  it("gives nothing for a computer that is unread", () => {
    const unread = [computerWith("Home Mac", { kind: "unread" })];
    expect(holdersNote(withBen, { hasComputer: true, onComputers: unread })).toBeUndefined();
  });
});

describe("onNoOtherPhone", () => {
  const DAY_MS = 24 * 60 * 60_000;
  const now = 100 * DAY_MS;
  function off(days: number) {
    return { ...w("Ben", false), lastSeenAt: now - days * DAY_MS };
  }

  it("has what no phone seen in the last 30 days has, opened on this one or not", () => {
    const cases: Record<string, PhotoHolders | undefined> = {
      nobody: h({}),
      notOpenedHere: h({ here: false }),
      onlyPreview: h({ previews: [w("Ben")] }),
      neverSeen: h({ others: [w("Ben", false)] }),
      longAgo: h({ quiet: [off(30)] }),
      wrongClock: h({ others: [off(-2)] }),
      connected: h({ others: [w("Ben")] }),
      seenLately: h({ quiet: [off(29)] }),
      oneOfTwo: h({ others: [w("Cy", false)], quiet: [off(5)] }),
      unknown: undefined,
      removed: { kind: "removed", here: true },
    };
    const photos = Object.entries(cases).map(([id, holders]) => ({ id, holders }) as Photo);
    expect(onNoOtherPhone(photos, { now }).map(({ id }) => id)).toEqual([
      "nobody",
      "notOpenedHere",
      "onlyPreview",
      "neverSeen",
      "longAgo",
      "wrongClock",
    ]);
  });
});

describe("sendingWords", () => {
  function words(ben: { connected: boolean; lastSeenAt?: number }): string {
    return sendingWords({ key: "Ben", name: "Ben", ...ben }, { now: NOW });
  }

  it("a photo is on its way to a phone that is on, or was a moment ago", () => {
    expect(words({ connected: true })).toBe("On its way");
    expect(words({ connected: false, lastSeenAt: NOW - 10_000 })).toBe("On its way");
  });

  it("a phone that is off or was never seen is not connected", () => {
    expect(words({ connected: false, lastSeenAt: NOW - 60_000 })).toBe("Not connected");
    expect(words({ connected: false })).toBe("Not connected");
  });

  it("ages with now", () => {
    expect(words({ connected: false, lastSeenAt: NOW - 29_000 })).toBe("On its way");
    expect(words({ connected: false, lastSeenAt: NOW - 30_000 })).toBe("Not connected");
  });
});

describe("holdersSheetRows", () => {
  it("lists only this phone on a removed phone", () => {
    const rows = {
      others: [],
      quiet: [],
      unsure: [],
      waiting: [],
      previews: [],
      former: [],
      left: [],
    };
    expect(holdersSheetRows({ kind: "removed", here: true })).toEqual({
      youArriving: false,
      ...rows,
    });
    expect(holdersSheetRows({ kind: "removed", here: false })).toEqual({
      youArriving: true,
      ...rows,
    });
  });
  it("carry waiting", () => {
    expect(holdersSheetRows(h({ waiting: [w("Maya")] })).waiting).toEqual([w("Maya")]);
    expect(holdersSheetRows(undefined).waiting).toEqual([]);
  });
  it("you are arriving only when not here", () => {
    expect(holdersSheetRows(h({ here: false })).youArriving).toBe(true);
    expect(holdersSheetRows(h({})).youArriving).toBe(false);
  });
  it("passes the sections through", () => {
    const rows = holdersSheetRows(h({ others: [m("a")], unsure: [m("b")], former: ["c"] }));
    expect(rows.others).toEqual([m("a")]);
    expect(rows.unsure).toEqual([m("b")]);
    expect(rows.former).toEqual(["c"]);
    expect(holdersSheetRows(h({ left: ["Cleo"] })).left).toEqual(["Cleo"]);
    expect(holdersSheetRows(undefined).left).toEqual([]);
  });
});

describe("lacksFullPhoto", () => {
  it("say nothing for no names", () => {
    expect(lacksFullPhoto([])).toBe("");
  });
  it("agree with one name", () => {
    expect(lacksFullPhoto(["Cy"])).toBe("Cy doesn't have the full photo.");
  });
  it("agree with two names", () => {
    expect(lacksFullPhoto(["Cy", "Dan"])).toBe("Cy and Dan don't have the full photo.");
  });
});

describe("deleteDetail", () => {
  const gone = "It will be deleted for everyone.";
  const back = "Copies saved outside Justus stay.";
  it("says it is gone for everyone without holders", () => {
    expect(deleteDetail(undefined)).toBe(`${gone} ${back}`);
  });
  it("says only that it is gone when no one else has it", () => {
    expect(deleteDetail(h({ unsure: [m("Jo")], left: ["Al"] }))).toBe(`${gone} ${back}`);
  });
  it("names one removed person who keeps a copy", () => {
    expect(deleteDetail(h({ former: ["Ben"] }))).toBe(
      `${gone} Ben was removed and keeps a copy on their phone. ${back}`,
    );
  });
  it("names no removed person when several", () => {
    expect(deleteDetail(h({ former: ["Ben", "Cy"] }))).toBe(`${gone} ${back}`);
  });
  it("says the same whoever has it", () => {
    expect(deleteDetail(h({ others: [m("Nils")] }))).toBe(`${gone} ${back}`);
    expect(deleteDetail(h({ others: [m("Nils"), m("Maya"), m("Ben")] }))).toBe(`${gone} ${back}`);
  });
  it("names who does not have it, not who does", () => {
    expect(deleteDetail(h({ others: [m("Ben")], waiting: [w("Cy")] }))).toBe(
      `${gone} Cy doesn't have the full photo. Copies saved outside Justus stay.`,
    );
  });
  it("names only who lacks it", () => {
    expect(deleteDetail(h({ waiting: [w("Ben")] }))).toBe(
      `${gone} Ben doesn't have the full photo. Copies saved outside Justus stay.`,
    );
  });
});

describe("deletedMessage", () => {
  const now = 1_000_000;
  const off = (name: string) => ({ key: name, name, connected: false, lastSeenAt: now - 60_000 });
  const rows: [string, Partial<PhotoHolders>, string][] = [
    ["alone", {}, "Deleted “Sunset”."],
    [
      "connected phones, whatever they have of it",
      { others: [m("Ben")], previews: [m("Ana")], waiting: [w("Cy")] },
      "Deleted “Sunset”.",
    ],
    [
      "holder away",
      { others: [m("Ben"), off("Dan")] },
      "Deleted “Sunset”. Dan will see it's gone when connected.",
    ],
    [
      "only unsure, former, left",
      { unsure: [m("Ben")], former: ["Eve"], left: ["Fay"] },
      "Deleted “Sunset”.",
    ],
  ];
  it.each(rows)("%s", (_, p, text) => {
    expect(deletedMessage("Sunset", h(p), {}, now)).toBe(text);
  });
  it("without holders", () => {
    expect(deletedMessage("Sunset", undefined, {}, now)).toBe("Deleted “Sunset”.");
  });
  it("names a person with only a preview by the friend name", () => {
    expect(
      deletedMessage(
        "Sunset",
        h({ previews: [{ ...off("Ben"), identity: "id-b" }] }),
        { "id-b": "Benny" },
        now,
      ),
    ).toBe("Deleted “Sunset”. Benny will see it's gone when connected.");
  });
  it("uses the friend name, else the phone's own name", () => {
    const others = [{ ...off("Ben"), identity: "id-b" }, off("Zed")];
    expect(deletedMessage("Sunset", h({ others }), { "id-b": "Benny" }, now)).toBe(
      "Deleted “Sunset”. Benny and Zed will see it's gone when connected.",
    );
  });
});

describe("previews", () => {
  const gone = "It will be deleted for everyone.";
  it("the dialog says the same for who only has a preview", () => {
    expect(deleteDetail(h({ previews: [m("Ben")] }))).toBe(
      `${gone} Copies saved outside Justus stay.`,
    );
    expect(deleteDetail(h({ others: [m("Ben")], previews: [m("Cy")], waiting: [w("Dan")] }))).toBe(
      `${gone} Dan doesn't have the full photo. Copies saved outside Justus stay.`,
    );
  });
  it("the toast says who with only a preview finds out when connected", () => {
    const cara = { key: "Cara", name: "Cara", connected: false, lastSeenAt: 1 };
    expect(deletedMessage("b", h({ previews: [cara] }), {}, 1_000_000)).toBe(
      "Deleted “b”. Cara will see it's gone when connected.",
    );
  });
  it("sheet rows carry previews", () => {
    expect(holdersSheetRows(h({ previews: [m("Ben")] })).previews).toEqual([m("Ben")]);
    expect(holdersSheetRows(undefined).previews).toEqual([]);
  });
});

describe("a removed phone", () => {
  it("has nothing to say about others in the delete texts", () => {
    const removed: PhotoHolders = { kind: "removed", here: true };
    expect(deleteDetail(removed)).toBe(deleteDetail(undefined));
    expect(deletedMessage("a.jpg", removed, {}, 0)).toBe(deletedMessage("a.jpg", undefined, {}, 0));
  });
});

describe("a quiet phone in the delete dialog and toast", () => {
  const q = (name: string) => ({ key: name, name, connected: false, lastSeenAt: 1 });
  it("reads in the dialog like a fresh phone", () => {
    const holders = h({ others: [m("Cy")], quiet: [q("Ben")] });
    expect(deleteDetail(holders)).toBe(deleteDetail(h({ others: [m("Cy"), m("Ben")] })));
  });
  it("tells a quiet phone that is not connected it will see the photo gone", () => {
    const now = 10 * 86_400_000;
    expect(deletedMessage("a", h({ quiet: [q("Ben")] }), {}, now)).toBe(
      deletedMessage("a", h({ others: [q("Ben")] }), {}, now),
    );
    expect(deletedMessage("a", h({ quiet: [q("Ben")] }), {}, now)).toContain(
      "Ben will see it's gone when connected.",
    );
  });
  it("passes quiet through to the sheet rows", () => {
    expect(holdersSheetRows(h({ quiet: [q("Ben")] })).quiet).toEqual([q("Ben")]);
    expect(holdersSheetRows(undefined).quiet).toEqual([]);
  });
});

describe("leaverHolders", () => {
  const ph = (p?: Partial<PhotoHolders> | "removed") =>
    ({
      id: "x",
      holders:
        p === undefined ? undefined : p === "removed" ? { kind: "removed", here: true } : h(p),
    }) as never;

  it("knows an empty list, with nothing only on this phone", () => {
    expect(leaverHolders([])).toEqual({ kind: "known", keys: new Set(), sole: [] });
  });
  it("is unknown when any photo's list is unset or from a removed phone", () => {
    expect(leaverHolders([ph({}), ph()])).toEqual({ kind: "unknown" });
    expect(leaverHolders([ph("removed")])).toEqual({ kind: "unknown" });
  });
  it("collects keys from full copies, quiet holders and previews across photos", () => {
    const quiet = { ...m("Q"), lastSeenAt: 1 };
    const got = leaverHolders([
      ph({ others: [m("A")] }),
      ph({ quiet: [quiet], previews: [m("P")] }),
    ]);
    expect(got).toEqual({ kind: "known", keys: new Set(["A", "Q", "P"]), sole: [] });
  });
  it("counts a photo only waiting on others as sole", () => {
    expect(leaverHolders([ph({ waiting: [m("A")] })])).toMatchObject({
      sole: [{ holders: { waiting: [m("A")] } }],
    });
  });
  it("does not count a photo someone is unsure about, or a removed person kept, as sole", () => {
    expect(leaverHolders([ph({ unsure: [m("A")] })])).toMatchObject({ sole: [] });
    expect(leaverHolders([ph({ former: ["Z"] })])).toMatchObject({ sole: [] });
  });
  it("does not count a photo only previewed, or only held by a quiet phone, as sole", () => {
    expect(leaverHolders([ph({ previews: [m("P")] })])).toMatchObject({ sole: [] });
    expect(leaverHolders([ph({ quiet: [{ ...m("Q"), lastSeenAt: 1 }] })])).toMatchObject({
      sole: [],
    });
  });
});

describe("leaverHolders of a video", () => {
  function video(over: Partial<InAlbumHolders>): Photo {
    return { id: "v", video: { durationMs: 1000 }, holders: h(over) } as unknown as Photo;
  }

  it("does not count a phone with only its still picture", () => {
    const still = video({ previews: [m("P")] });
    expect(leaverHolders([still])).toEqual({ kind: "known", keys: new Set(), sole: [still] });
  });

  it("counts a phone with all of it, also one that has been quiet", () => {
    const quiet = [{ ...m("Q"), lastSeenAt: 1 }];
    const videos = [video({ others: [m("A")], previews: [m("P")] }), video({ quiet })];
    expect(leaverHolders(videos)).toEqual({
      kind: "known",
      keys: new Set(["A", "Q"]),
      sole: [],
    });
  });

  it("is not only here while a phone has not said, or a removed person kept it", () => {
    const videos = [
      video({ previews: [m("P")], unsure: [m("A")] }),
      video({ previews: [m("P")], former: ["Z"] }),
    ];
    expect(leaverHolders(videos)).toMatchObject({ sole: [] });
  });
});

describe("memberKeeps", () => {
  const ph = (id: string, by: string, mine: boolean, holders?: PhotoHolders) =>
    ({ id, mine, member: m(by), holders }) as unknown as Photo;
  it("lists full copies, never previews or the person's own", () => {
    const ben = m("Ben");
    const photos = [
      ph("a", "Ada", true, h({ others: [ben] })),
      ph("b", "Cy", false, h({ quiet: [{ ...ben, lastSeen: 0 } as never] })),
      ph("c", "Cy", false, h({ previews: [ben] })),
      ph("d", "Cy", false, h({ waiting: [ben] })),
      ph("e", "Ben", false, h({})),
    ];
    expect(memberKeeps(photos, "Ben")).toEqual({
      kind: "known",
      photos: [photos[0], photos[1]],
    });
    expect(memberKeeps([], "Ben")).toEqual({ kind: "known", photos: [] });
  });
  it("is unknown when Ben has not said for a photo or a list is missing", () => {
    expect(memberKeeps([ph("a", "Ada", true, h({ unsure: [m("Ben")] }))], "Ben").kind).toBe(
      "unknown",
    );
    expect(memberKeeps([ph("a", "Ada", true, h({}))], "Ben").kind).toBe("unknown");
    expect(memberKeeps([ph("a", "Ben", false)], "Ben").kind).toBe("unknown");
    expect(memberKeeps([ph("a", "Ada", true, { kind: "removed", here: true })], "Ben").kind).toBe(
      "unknown",
    );
  });
});

describe("a video", () => {
  const now = 1_000_000;

  it("comes to this phone when it is played", () => {
    const away = { here: false, previewHere: true };
    const lines = [
      h({ ...away, others: [m("Ben")] }),
      h({ ...away, others: [m("Ana"), m("Ben")] }),
      h({ ...away, others: [m("Ben")], former: ["Eve"] }),
      h(away),
      h({ ...away, others: [m("Ben")], waiting: [w("Cy"), w("Dan", false)] }),
    ].map((holders) => videoElsewhere(holders, { now }));
    expect(lines).toEqual([
      "On Ben's phone. Downloads to yours when you play it.",
      "On Ana's and Ben's phones. Downloads to yours when you play it.",
      "On 2 phones. Downloads to yours when you play it.",
      "Not on your phone yet. It downloads when you play it.",
      "On Ben's phone. Downloads to yours when you play it.",
    ]);
  });

  it("names the phones that had it last, with the day", () => {
    const today = new Date(2026, 10, 18, 9, 0).getTime();
    const quiet = [
      { ...w("Ben", false), lastSeenAt: new Date(2026, 10, 13, 20, 0).getTime() },
      { ...w("Cy", false), lastSeenAt: new Date(2026, 10, 9, 20, 0).getTime() },
    ];
    expect(videoElsewhere(h({ here: false, quiet }), { now: today })).toBe(
      "Not on your phone yet. It downloads when you play it. Ben's phone last had it Friday, Cy's phone last had it November 9, 2026.",
    );
  });

  it("only arrives on a phone that was removed", () => {
    expect(videoElsewhere({ kind: "removed", here: false }, { now })).toBe("Not on this phone");
  });

  it("is only on this phone until someone else plays it, when nobody else has it", () => {
    const quiet = [{ ...m("Ben"), lastSeenAt: now }];
    const texts = [
      h({ previews: [m("Ana")], waiting: [w("Cy")] }),
      h({}),
      h({ previews: [m("Ana")], unsure: [m("Cy")] }),
      h({ former: ["Eve"], previews: [m("Ana")] }),
      h({ quiet, previews: [m("Ana")] }),
    ].map((holders) => holdersNote({ holders, video }));
    expect(texts.map((text) => text === copy("holders.video_only_here"))).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
  });

  it("says what its deletion takes from this phone and from others", () => {
    const others = [m("Ana"), m("Ben")];
    const back = "Copies saved outside Justus stay.";
    const gone = "It will be deleted for everyone";
    const details = [
      { mine: true, holders: h({ waiting: [w("Cy")] }) },
      { mine: true, holders: h({ others: [m("Ben")] }) },
      { mine: false, holders: h({ others }) },
      { mine: false, holders: h({ here: false, others: [m("Ben")] }) },
    ].map((video) => videoDeleteDetail(video));
    expect(details).toEqual([
      `${gone}, also from Justus on this phone. Your original video stays. ${back}`,
      `${gone}, also from Justus on this phone. Your original video stays. ${back}`,
      `${gone}, your own copy in Justus too. ${back}`,
      `${gone}. ${back}`,
    ]);
  });

  it("does not say who had it once it is deleted", () => {
    const holders = h({ others: [w("Ben", false)], previews: [m("Ana")], waiting: [w("Cy")] });
    expect(deletedMessage("Sunset", holders, {}, now)).toBe(
      "Deleted “Sunset”. Ben will see it's gone when connected.",
    );
  });
});
