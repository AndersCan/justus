import { describe, expect, test } from "vite-plus/test";
import {
  holdOffer,
  keepInvitedRoles,
  coMemberIdentities,
  MAX_OFFERS_PER_SENDER,
  mayShowOfferFrom,
  offerOthers,
} from "./offers";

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

describe("mayShowOfferFrom", () => {
  const none = { isFriend: false, coMembers: new Set<string>(), albumAdmins: new Set<string>() };

  test("a stranger is turned away", () => {
    expect(mayShowOfferFrom(a, none)).toBe(false);
  });

  test("a friend, a co-member or an Admin of one of our albums may send one", () => {
    expect(mayShowOfferFrom(a, { ...none, isFriend: true })).toBe(true);
    expect(mayShowOfferFrom(a, { ...none, coMembers: new Set([a]) })).toBe(true);
    expect(mayShowOfferFrom(a, { ...none, albumAdmins: new Set([a]) })).toBe(true);
    expect(mayShowOfferFrom(a, { ...none, albumAdmins: new Set([b]) })).toBe(false);
  });
});

describe("coMemberIdentities", () => {
  test("counts who presence heard and who an album lists, before any device text", () => {
    expect([...coMemberIdentities([], [{ k1: a }])]).toEqual([a]);
    expect([...coMemberIdentities([b], [{ k1: a }, {}])].sort()).toEqual([a, b].sort());
  });

  test("a stranger in no list is still not a co-member", () => {
    expect(coMemberIdentities([], []).has(a)).toBe(false);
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
