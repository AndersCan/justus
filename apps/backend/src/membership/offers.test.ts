import { describe, expect, test } from "vite-plus/test";
import {
  answerToOffer,
  holdOffer,
  holdUnsure,
  keepInvitedRoles,
  MAX_OFFERS_PER_SENDER,
  MAX_UNSURE_OFFERS,
  MAX_UNSURE_PER_SENDER,
  offerOthers,
} from "./offers";
import type { Standing, StandingName } from "../albums/person-in-album-machine";

const a = "a".repeat(64);
const b = "b".repeat(64);
const offer = (code: string, owner: string, albumName = "Lisbon") => ({
  code,
  owner,
  albumName,
  ownerName: "Nils",
});

describe("holdOffer", () => {
  test("adds an invite", () => {
    expect(holdOffer([], offer("c1", a))).toEqual([offer("c1", a)]);
  });

  test("the same code and Admin replaces the old invite", () => {
    const held = holdOffer([offer("c1", a)], offer("c1", a, "Porto"));
    expect(held).toEqual([offer("c1", a, "Porto")]);
  });

  test("the same code from another Admin, or another code, is kept", () => {
    expect(holdOffer([offer("c1", a)], offer("c1", b))).toHaveLength(2);
    expect(holdOffer([offer("c1", a)], offer("c2", a))).toHaveLength(2);
  });
});

describe("holdOffer cap", () => {
  test("one sender cannot hold more than the cap; the oldest go first", () => {
    let held = [offer("other", b)];
    for (let i = 0; i < MAX_OFFERS_PER_SENDER + 5; i++) held = holdOffer(held, offer(`c${i}`, a));
    const fromA = held.filter((o) => o.owner === a);
    expect(fromA).toHaveLength(MAX_OFFERS_PER_SENDER);
    expect(fromA[0].code).toBe("c5");
    expect(fromA.at(-1)?.code).toBe(`c${MAX_OFFERS_PER_SENDER + 4}`);
    expect(held.filter((o) => o.owner === b)).toHaveLength(1);
  });

  test("replacing an existing invite at the cap drops nothing", () => {
    let held: ReturnType<typeof holdOffer> = [];
    for (let i = 0; i < MAX_OFFERS_PER_SENDER; i++) held = holdOffer(held, offer(`c${i}`, a));
    held = holdOffer(held, offer("c0", a, "Porto"));
    expect(held).toHaveLength(MAX_OFFERS_PER_SENDER);
  });
});

interface AlbumOptions {
  standing?: Standing;
  areListsRead?: boolean;
  unknownHolders?: string[];
}

/** An album of this phone, with `a` in it as `standing` says. */
function albumWith({ standing, areListsRead = true, unknownHolders = [] }: AlbumOptions) {
  return {
    unknownHolders: new Set(unknownHolders),
    serving: {
      areListsRead,
      admin: undefined,
      standings: standing ? { [a]: standing } : {},
      whose: (identity: string) => ({ person: identity, isShutOut: false }),
    },
  };
}

function standing(name: StandingName): Standing {
  return { name, counter: 1, wasListed: true };
}

describe("answerToOffer", () => {
  const none = {
    isFriend: false,
    albumAdmins: new Set<string>(),
    metSinceStart: new Set<string>(),
    albums: [],
  };

  test("a stranger is turned away", () => {
    expect(answerToOffer(a, none)).toBe("refuse");
    expect(answerToOffer(a, { ...none, albums: [albumWith({})] })).toBe("refuse");
    expect(answerToOffer(a, { ...none, albumAdmins: new Set([b]) })).toBe("refuse");
  });

  test("a friend, an Admin of one of our albums, or somebody in one may send one", () => {
    const albums = [albumWith({}), albumWith({ standing: standing("inAlbum") })];
    expect(answerToOffer(a, { ...none, isFriend: true })).toBe("show");
    expect(answerToOffer(a, { ...none, albumAdmins: new Set([a]) })).toBe("show");
    expect(answerToOffer(a, { ...none, albums })).toBe("show");
  });

  test("somebody met since the start may send one, unless they went out of an album", () => {
    const met = { ...none, metSinceStart: new Set([a]) };
    expect(answerToOffer(a, { ...met, albums: [albumWith({})] })).toBe("show");
    expect(answerToOffer(a, { ...met, albums: [albumWith({ areListsRead: false })] })).toBe(
      "sayNothing",
    );
    const albums = [albumWith({ standing: standing("left") }), albumWith({})];
    expect(answerToOffer(a, { ...met, albums })).toBe("refuse");
  });

  test("nothing is said while the lists are not read, or name somebody unknown", () => {
    const unread = albumWith({ standing: standing("inAlbum"), areListsRead: false });
    const withUnknown = albumWith({ unknownHolders: ["drive"] });
    expect(answerToOffer(a, { ...none, albums: [unread] })).toBe("sayNothing");
    expect(answerToOffer(a, { ...none, albums: [withUnknown] })).toBe("sayNothing");
  });

  test.each(["removing", "removed", "left"] as const)("somebody %s is turned away", (name) => {
    const album = { standing: standing(name), unknownHolders: ["drive"] };
    const albums = [albumWith(album), albumWith({ ...album, areListsRead: false })];
    expect(answerToOffer(a, { ...none, albums })).toBe("refuse");
  });
});

describe("holdUnsure", () => {
  const unsure = (code: string, { connId = 1, sender = a } = {}) => {
    const said = { kind: "offer", code, albumName: "Lisbon", ownerName: "Nils" } as const;
    return { connId, sender, offer: said };
  };

  test("keeps the newest of the same invite, and no more than the cap", () => {
    expect(holdUnsure([unsure("c1")], unsure("c1", { connId: 2 }))).toEqual([
      unsure("c1", { connId: 2 }),
    ]);
    const full = Array.from({ length: MAX_UNSURE_OFFERS }, (_, at) =>
      unsure(`c${at}`, { sender: `s${at}` }),
    );
    const held = holdUnsure(full, unsure("new"));
    expect(held).toHaveLength(MAX_UNSURE_OFFERS);
    expect(held.at(-1)).toEqual(unsure("new"));
  });

  test("one sender cannot push out the invite of another; their own oldest go first", () => {
    const others = unsure("other", { sender: b });
    const sent = Array.from({ length: MAX_UNSURE_OFFERS }, (_, at) => unsure(`c${at}`));
    const held = sent.reduce((all, next) => holdUnsure(all, next), holdUnsure([], others));
    expect(held).toEqual([others, ...sent.slice(-MAX_UNSURE_PER_SENDER)]);
  });
});

describe("keepInvitedRoles", () => {
  test("keeps the role of an invited friend", () => {
    expect(keepInvitedRoles({ [a]: "reader", [b]: "member" }, [a], {})).toEqual({ [a]: "reader" });
  });

  test("keeps the role of a friend whose invite is waiting", () => {
    expect(keepInvitedRoles({ [a]: "reader" }, [], { [a]: 1 })).toEqual({ [a]: "reader" });
    expect(keepInvitedRoles({ [a]: "reader" }, undefined, { [a]: 0 })).toEqual({ [a]: "reader" });
  });

  test("is undefined when no friend is left or there were no roles", () => {
    expect(keepInvitedRoles({ [a]: "reader" }, [], undefined)).toBeUndefined();
    expect(keepInvitedRoles(undefined, [a], {})).toBeUndefined();
  });
});

describe("offerOthers", () => {
  const person = (key: string, name: string, addedAt: number) => ({ key, name, addedAt });
  const options = {
    adminKey: "admin",
    recipient: "id-ben",
    identityOf: (key: string) => (key === "unknown" ? undefined : `id-${key}`),
  };

  test("names the others, earliest first, ties as given, with the identities it knows", () => {
    const entries = [
      person("nils", "Nils", 3),
      person("unknown", "Uma", 3),
      person("cara", " Cara ", 1),
    ];
    expect(offerOthers(entries, options)).toStrictEqual({
      count: 3,
      people: [
        { name: "Cara", identity: "id-cara" },
        { name: "Nils", identity: "id-nils" },
        { name: "Uma" },
      ],
    });
  });

  test("leaves out the Admin and the friend invited, and counts a key once", () => {
    const entries = [
      person("admin", "Ada", 1),
      person("ben", "Ben", 2),
      person("cara", "Cara", 3),
      person("cara", "Cara as a Viewer", 0),
    ];
    expect(offerOthers(entries, options)).toEqual({
      count: 1,
      people: [{ name: "Cara", identity: "id-cara" }],
    });
  });

  test("is undefined when nobody else is in", () => {
    expect(offerOthers([], options)).toBeUndefined();
    expect(offerOthers([person("admin", "Ada", 1)], options)).toBeUndefined();
  });

  test("lists 20 and counts all; a nameless person is counted, not listed", () => {
    const entries = [
      person("blank", "  ", 0),
      ...Array.from({ length: 24 }, (_, i) => person(`p${i}`, i ? `p${i}` : "n".repeat(90), i + 1)),
    ];
    const others = offerOthers(entries, options);
    expect(others?.count).toBe(25);
    expect(others?.people).toHaveLength(20);
    expect(others?.people[0]?.name).toBe("n".repeat(80));
    expect(others?.people[19]?.name).toBe("p19");
  });
});
