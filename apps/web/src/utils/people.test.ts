// @vitest-environment happy-dom
import { describe, it, expect } from "vite-plus/test";
import { render } from "lit-html";
import { copy } from "../copy/copy";
import type { JoinRequest, SyncStatus } from "@justus/core";
import type { RequestRow } from "./people";
import {
  buildPeople,
  clashFriend,
  presenceWords,
  nameList,
  shownName,
  requestRowOf,
  requestsHint,
  addAsksOf,
  invitePeopleLine,
} from "./people";

const NOW = 1_000_000_000;

const status = (role: "creator" | "member", over: Partial<SyncStatus> = {}): SyncStatus =>
  ({
    folder: { id: "f1", role },
    members: [
      { key: "me", name: "Nils", admin: role === "creator", connected: true },
      {
        key: "a",
        name: "Maya",
        admin: role !== "creator",
        connected: false,
        lastSeenAt: NOW - 7_200_000,
      },
      { key: "b", name: "Alex", admin: false, connected: true },
    ],
    ...over,
  }) as SyncStatus;

const request = (folderId: string): JoinRequest => ({
  requesterKey: "k",
  requesterName: "Sam",
  folderId,
  folderName: "Trip",
  shareKey: "s",
  requestedAt: 0,
});

describe("buildPeople viewers", () => {
  it("a viewer gets a presence line like anyone else", () => {
    const s = {
      folder: { id: "f1", role: "creator" },
      members: [
        { key: "me", name: "Maya", admin: true, connected: true },
        { key: "v", name: "Nils", admin: false, connected: true, viewer: true },
        {
          key: "w",
          name: "Vera",
          admin: false,
          connected: false,
          viewer: true,
          lastSeenAt: NOW - 120_000,
        },
        { key: "c", name: "Ana", admin: false, connected: false },
      ],
    } as SyncStatus;
    const [, nils, vera, ana] = buildPeople(s, [], {}, { now: NOW }).people;
    expect(nils.viewer).toBe(true);
    expect(nils.presence).toBe("connected");
    expect(vera.viewer).toBe(true);
    expect(vera.presence).toMatch(/^Phone off, last seen/);
    expect(ana.viewer).toBe(false);
    expect(ana.presence).toBe("hasn't connected yet");
  });
});

describe("buildPeople friends", () => {
  const withIdentity = (): SyncStatus =>
    ({
      folder: { id: "f1", role: "member" },
      members: [
        { key: "me", name: "Nils", admin: false, connected: true, identity: "i-me" },
        { key: "a", name: "Maya", admin: true, connected: true, identity: "i-maya" },
        { key: "b", name: "Alex", admin: false, connected: true },
      ],
    }) as SyncStatus;

  it("shows the friend name, keeps the own name, and marks the row", () => {
    const p = buildPeople(withIdentity(), [], { "i-maya": "Mum" }, { now: NOW }).people;
    expect(p.find((x) => x.key === "a")).toMatchObject({
      name: "Mum",
      ownName: "Maya",
      friend: true,
      tappable: true,
    });
  });

  it("gives the same name for the same identity in another album", () => {
    const other = withIdentity();
    other.folder = { id: "f2", role: "member" } as SyncStatus["folder"];
    other.members[1] = { ...other.members[1]!, key: "different-drive" };
    const friends = { "i-maya": "Mum" };
    const first = buildPeople(withIdentity(), [], friends, { now: NOW }).people;
    const second = buildPeople(other, [], friends, { now: NOW }).people;
    expect(second.find((x) => x.admin)?.name).toBe("Mum");
    expect(first.find((x) => x.admin)?.name).toBe("Mum");
  });

  it("never makes you a friend or tappable", () => {
    const p = buildPeople(withIdentity(), [], { "i-me": "Me" }, { now: NOW }).people;
    expect(p[0]).toMatchObject({ you: true, name: "Nils", friend: false, tappable: false });
  });

  it("does not make a member without an identity tappable", () => {
    const alex = buildPeople(withIdentity(), [], {}, { now: NOW }).people.find(
      (x) => x.key === "b",
    );
    expect(alex).toMatchObject({ tappable: false, friend: false });
  });
});

describe("buildPeople", () => {
  it("lists you first, then the Admin, with presence wording", () => {
    const p = buildPeople(status("member"), [], {}, { now: NOW });
    expect(p.people.map((x) => x.name)).toEqual(["Nils", "Maya", "Alex"]);
    expect(p.people[0].presence).toBe("");
    expect(p.people[1].presence).toBe("Phone off, last seen 2 hr ago");
    expect(p.people[2].presence).toBe("connected");
  });

  it("shows pending requests for this album to the Admin only", () => {
    const reqs = [request("f1"), request("other")];
    expect(buildPeople(status("creator"), reqs, {}, { now: NOW }).requests).toHaveLength(1);
    expect(buildPeople(status("member"), reqs, {}, { now: NOW }).requests).toHaveLength(0);
  });

  it("names a request by your friend name when its identity is saved", () => {
    const reqs = [{ ...request("f1"), requesterName: "Ben", requesterIdentity: "id-ben" }];
    const [r] = buildPeople(status("creator"), reqs, { "id-ben": "Dad" }, { now: NOW }).requests;
    expect(r).toMatchObject({ name: "Dad", friend: true, requesterName: "Ben" });
  });

  it("keeps the asker's own name for a stranger or a request without identity", () => {
    const reqs = [
      { ...request("f1"), requesterName: "Ben", requesterIdentity: "id-x" },
      { ...request("f1"), requesterName: "Zoe" },
    ];
    const rows = buildPeople(status("creator"), reqs, { "id-ben": "Dad" }, { now: NOW }).requests;
    expect(rows.map((r) => [r.name, r.friend])).toEqual([
      ["Ben", false],
      ["Zoe", false],
    ]);
  });

  it("handles no status", () => {
    expect(buildPeople(null, [], {}, { now: NOW }).people).toEqual([]);
  });
});

describe("presenceWords", () => {
  const at = (ago: number) => ({ connected: false, lastSeenAt: NOW - ago });
  it("never says online", () => {
    expect(presenceWords({ connected: true }, { now: NOW })).toBe("connected");
    expect(presenceWords({ connected: false }, { now: NOW })).toBe("hasn't connected yet");
  });
  it("says connected for a gap under 30 s and Phone off from 30 s", () => {
    expect(presenceWords(at(29_999), { now: NOW })).toBe("connected");
    expect(presenceWords(at(30_000), { now: NOW })).toBe("Phone off, last seen just now");
  });
  it("prints the row line for an off friend and not for a connected one", () => {
    const [you, maya, alex] = buildPeople(status("member"), [], {}, { now: NOW }).people;
    expect([you!.showPresence, maya!.showPresence, alex!.showPresence]).toEqual([
      false,
      true,
      false,
    ]);
    expect([maya!.connected, alex!.connected]).toEqual([false, true]);
  });
  it("a friend lost 10 s ago still counts as connected", () => {
    const s = status("member");
    s.members[1] = { ...s.members[1]!, lastSeenAt: NOW - 10_000 };
    expect(buildPeople(s, [], {}, { now: NOW }).people[1]!.connected).toBe(true);
  });
  it("a friend lost 10 s ago is connected for the row but has no open connection; open rows say so", () => {
    const members = status("member").members.map((m, i) =>
      i === 0 ? { ...m, connected: false } : i === 1 ? { ...m, lastSeenAt: NOW - 10_000 } : m,
    );
    const [you, maya, alex] = buildPeople(
      { ...status("member"), members },
      [],
      {},
      { now: NOW },
    ).people;
    expect([
      you?.connectionOpen,
      maya?.connected,
      maya?.connectionOpen,
      alex?.connectionOpen,
    ]).toEqual([true, true, false, true]);
  });
});

describe("clashFriend", () => {
  const friends = { "id-ben": "Dad", "id-ann": "Ann Lee" };
  it.each([
    ["dad", "Dad"],
    ["  DAD ", "Dad"],
    ["ann   lee", "Ann Lee"],
    ["Dadd", undefined],
    ["Dad 2", undefined],
    ["", undefined],
    ["   ", undefined],
  ])("%j -> %j", (name, want) => {
    expect(clashFriend(name, friends)).toBe(want);
  });
  it("matches nothing without friends", () => {
    expect(clashFriend("Dad", {})).toBeUndefined();
  });
  it("returns the smaller saved name when two friends match", () => {
    expect(clashFriend("dad", { a: "dad", b: "Dad" })).toBe("Dad");
    expect(clashFriend("dad", { a: "Dad", b: "dad" })).toBe("Dad");
  });
});

describe("buildPeople name clash", () => {
  const friends = { "id-ben": "Dad" };
  const ask = (key: string, name: string, identity?: string): JoinRequest => ({
    ...request("f1"),
    requesterKey: key,
    requesterName: name,
    ...(identity !== undefined && { requesterIdentity: identity }),
  });
  const admin = (): SyncStatus =>
    ({
      folder: { id: "f1", role: "creator" },
      members: [
        { key: "me", name: "Dad", admin: true, connected: true, identity: "i-me" },
        { key: "m1", name: "Ben", admin: false, connected: true, identity: "id-ben" },
        { key: "m2", name: "dad", admin: false, connected: true, identity: "id-x" },
        { key: "m3", name: "DAD", admin: false, connected: true },
      ],
    }) as SyncStatus;

  it("marks non-friend requests that use a friend's name", () => {
    const rows = buildPeople(
      admin(),
      [ask("r1", "Ben", "id-ben"), ask("r2", " dad ", "id-x"), ask("r3", "DAD")],
      friends,
      { now: NOW },
    ).requests;
    expect(rows.find((r) => r.requesterKey === "r1")).not.toHaveProperty("clash");
    expect(rows.find((r) => r.requesterKey === "r2")).toMatchObject({
      clash: "Dad",
      name: " dad ",
    });
    expect(rows.find((r) => r.requesterKey === "r3")).toMatchObject({ clash: "Dad" });
  });

  it("a friend is never a clash, even when another friend has the same name", () => {
    const rows = buildPeople(
      admin(),
      [ask("r1", "Ben", "id-ben")],
      { "id-ben": "Dad", z: "Ben" },
      { now: NOW },
    ).requests;
    expect(rows[0]).not.toHaveProperty("clash");
  });

  it("marks members that are not you or a friend", () => {
    const p = buildPeople(admin(), [], friends, { now: NOW }).people;
    const by = (k: string) => p.find((x) => x.key === k)!;
    expect(by("m2").clash).toBe("Dad");
    expect(by("m3").clash).toBe("Dad");
    expect(by("m1")).not.toHaveProperty("clash");
    expect(by("me")).not.toHaveProperty("clash");
  });

  it("marks nobody without friends", () => {
    const vm = buildPeople(admin(), [ask("r2", "dad", "id-x")], {}, { now: NOW });
    expect(vm.requests.some((r) => "clash" in r)).toBe(false);
    expect(vm.people.some((x) => "clash" in x)).toBe(false);
  });
});

describe("requestsHint", () => {
  const row = (over: Partial<RequestRow>): RequestRow => ({
    ...request("f1"),
    name: "Sam",
    friend: false,
    ...over,
  });
  it("is empty for one link ask with a code", () => {
    expect(requestsHint([row({ viaInvite: true, checkCode: "a b c" })])).toBe("");
  });
  it("is empty for a clash row", () => {
    expect(requestsHint([row({ checkCode: "a b c", clash: "Dad" })])).toBe("");
  });
  it("says how many asked by link at 2 or more", () => {
    const r = row({ viaInvite: true, checkCode: "a b c" });
    expect(requestsHint([r, r])).toBe(
      "2 people asked with your invite link. Decline anyone you don't know.",
    );
  });
  it("counts only the link asks in the number", () => {
    expect(requestsHint([row({ viaInvite: true }), row({ viaInvite: true }), row({})])).toBe(
      "2 people asked with your invite link. Decline anyone you don't know.",
    );
  });
  it("is empty for one link ask among others", () => {
    expect(
      requestsHint([row({ viaInvite: true, checkCode: "a b c" }), row({ checkCode: "d e f" })]),
    ).toBe("");
  });
  it("is empty otherwise", () => {
    expect(requestsHint([row({})])).toBe("");
    expect(requestsHint([])).toBe("");
  });
});

describe("requestRowOf", () => {
  const r = (requesterName: string, requesterIdentity?: string) =>
    ({ folderId: "f1", requesterKey: "k", requesterName, requesterIdentity }) as JoinRequest;

  it("names a saved friend by the saved name", () => {
    const row = requestRowOf(r("Maya", "i-maya"), { "i-maya": "Mum" });
    expect(row).toMatchObject({ name: "Mum", friend: true });
    expect(row.clash).toBeUndefined();
  });

  it("flags a stranger who typed a friend's name", () => {
    expect(requestRowOf(r("mum", "i-x"), { "i-maya": "Mum" })).toMatchObject({
      name: "mum",
      friend: false,
      clash: "Mum",
    });
  });

  it("keeps the typed name for anyone else", () => {
    const row = requestRowOf(r("Ben"), { "i-maya": "Mum" });
    expect(row).toMatchObject({ name: "Ben", friend: false });
    expect("clash" in row).toBe(false);
  });
});

describe("nameList", () => {
  it.each([
    [[], ""],
    [["Ann"], "Ann"],
    [["Ann", "Bo"], "Ann and Bo"],
    [["Ann", "Bo", "Cy"], "Ann, Bo and Cy"],
    [["Ann", "Bo", "Cy", "Di", "Ed", "Flo"], "Ann, Bo, Cy, Di, Ed and Flo"],
  ])("%j", (names, text) => {
    expect(nameList(names)).toBe(text);
  });
});

describe("person role", () => {
  const roleOf = (folder: Record<string, unknown>, members?: unknown[]) =>
    buildPeople(
      {
        ...status("member"),
        folder: { id: "f1", ...folder },
        ...(members && { members }),
      } as SyncStatus,
      [],
      {},
      { now: NOW },
    ).people;

  it("own row role follows the album", () => {
    expect(roleOf({ role: "creator" })[0].role).toBe("admin");
    expect(roleOf({ role: "member" })[0].role).toBe("collaborator");
    expect(roleOf({ role: "reader" })[0].role).toBe("viewer");
    expect(roleOf({ role: "reader", pending: true })[0].role).toBe("waiting");
    expect(roleOf({ role: "member", pending: true })[0].role).toBe("waiting");
  });

  it("other rows' role comes from admin and viewer", () => {
    const people = roleOf({ role: "creator" }, [
      { key: "me", name: "Me", admin: true, connected: true },
      { key: "a", name: "Ann", admin: true, connected: true },
      { key: "v", name: "Vic", admin: false, viewer: true, connected: true },
      { key: "c", name: "Cy", admin: false, connected: true },
    ]);
    expect(people.map((p) => [p.name, p.role])).toEqual([
      ["Me", "admin"],
      ["Ann", "admin"],
      ["Vic", "viewer"],
      ["Cy", "collaborator"],
    ]);
  });
});

describe("same name", () => {
  const ben = (key: string, identity: string, lastSeenAt?: number, connected = false) => ({
    key,
    name: "Ben",
    admin: false,
    connected,
    identity,
    ...(lastSeenAt !== undefined && { lastSeenAt }),
  });
  const withBens = (...bens: ReturnType<typeof ben>[]) => {
    const s = status("creator");
    return {
      ...s,
      members: [s.members[0]!, { key: "c", name: "Cy", admin: false, connected: true }, ...bens],
    } as SyncStatus;
  };
  const ask = (over: Partial<JoinRequest>): JoinRequest => ({
    ...request("f1"),
    requesterName: "Ben",
    requesterKey: "k2",
    requesterIdentity: "i2",
    ...over,
  });
  const threeDays = copy("people.phone_off_last_seen", {
    when: copy("people.last_seen", { when: copy("time.ago", { days: 3 }) }),
  });
  const old = NOW - 3 * 86_400_000;

  it("flags both rows with the same name, not other rows", () => {
    const vm = buildPeople(
      withBens(ben("k1", "i1", old), ben("k3", "i3", old)),
      [],
      {},
      { now: NOW },
    );
    expect(vm.people.map((p) => p.sameName === true)).toEqual([false, false, true, true]);
  });

  it("ignores case and spacing, and a lone name is unflagged", () => {
    const s = withBens(ben("k1", "i1", old));
    const m = [...s.members, { key: "k9", name: " ben ", admin: false, connected: true }];
    const vm = buildPeople({ ...s, members: m } as SyncStatus, [], {}, { now: NOW });
    expect(vm.people.filter((p) => p.sameName).length).toBe(2);
    expect(buildPeople(s, [], {}, { now: NOW }).people.some((p) => p.sameName)).toBe(false);
  });

  it("the request carries the presence of the Ben already in", () => {
    const vm = buildPeople(withBens(ben("k1", "i1", old)), [ask({})], {}, { now: NOW });
    expect(vm.requests[0]!.sameNameIn).toBe(threeDays);
  });

  it("uses the most recent presence when several match", () => {
    const vm = buildPeople(
      withBens(ben("k1", "i1", old), ben("k3", "i3", NOW - 86_400_000 * 1)),
      [ask({ requesterName: " ben" })],
      {},
      { now: NOW },
    );
    expect(vm.requests[0]!.sameNameIn).toBe(
      copy("people.phone_off_last_seen", {
        when: copy("people.last_seen", { when: copy("time.ago", { days: 1 }) }),
      }),
    );
    const live = buildPeople(
      withBens(ben("k1", "i1", old), ben("k3", "i3", undefined, true)),
      [ask({})],
      {},
      { now: NOW },
    );
    expect(live.requests[0]!.sameNameIn).toBe(copy("people.connected"));
  });

  it("the most recent match wins wherever it sits in the list", () => {
    const day = copy("people.phone_off_last_seen", {
      when: copy("people.last_seen", { when: copy("time.ago", { days: 1 }) }),
    });
    const recentFirst = withBens(ben("k3", "i3", NOW - 86_400_000), ben("k1", "i1", old));
    expect(buildPeople(recentFirst, [ask({})], {}, { now: NOW }).requests[0]!.sameNameIn).toBe(day);
    const liveFirst = withBens(ben("k3", "i3", undefined, true), ben("k1", "i1", old));
    expect(buildPeople(liveFirst, [ask({})], {}, { now: NOW }).requests[0]!.sameNameIn).toBe(
      copy("people.connected"),
    );
  });

  it("matches the shown names: a saved friend name counts, the typed name under it does not", () => {
    const savedAsBen = withBens({ ...ben("k1", "i1", old), name: "Benjamin" });
    expect(
      buildPeople(savedAsBen, [ask({})], { i1: "Ben" }, { now: NOW }).requests[0]!.sameNameIn,
    ).toBe(threeDays);
    const askerSaved = withBens(ben("k1", "i1", old));
    const row = buildPeople(askerSaved, [ask({})], { i2: "Benjamin" }, { now: NOW }).requests[0]!;
    expect(row.sameNameIn).toBeUndefined();
  });

  it("has no line for the same phone, the same key, another name or an empty name", () => {
    const s = withBens(ben("k1", "i1", old));
    const some = (r: JoinRequest) => buildPeople(s, [r], {}, { now: NOW }).requests[0]!.sameNameIn;
    expect(some(ask({ requesterIdentity: "i1" }))).toBeUndefined();
    expect(some(ask({ requesterKey: "k1" }))).toBeUndefined();
    expect(some(ask({ requesterName: "Dee" }))).toBeUndefined();
    expect(some(ask({ requesterName: " " }))).toBeUndefined();
  });

  it("without an identity on either side the key decides", () => {
    const { identity: _identity, ...noId } = ben("k1", "i1", old);
    const s = withBens(noId as ReturnType<typeof ben>);
    const some = (r: JoinRequest) => buildPeople(s, [r], {}, { now: NOW }).requests[0]!.sameNameIn;
    expect(some(ask({ requesterIdentity: undefined }))).toBe(threeDays);
    expect(some(ask({ requesterIdentity: undefined, requesterKey: "k1" }))).toBeUndefined();
  });

  it("an own row named Ben next to one other Ben flags both", () => {
    const s = status("creator");
    const own = { ...s.members[0]!, name: "Ben" };
    const vm = buildPeople(
      { ...s, members: [own, ben("k1", "i1", old)] } as SyncStatus,
      [],
      {},
      { now: NOW },
    );
    expect(vm.people.map((p) => p.sameName === true)).toEqual([true, true]);
  });

  it("the own row never matches", () => {
    const vm = buildPeople(status("creator"), [ask({ requesterName: "Nils" })], {}, { now: NOW });
    expect(vm.requests[0]!.sameNameIn).toBeUndefined();
  });
});

describe("shownName", () => {
  const friends = { "id-b": "Benny" };
  it("gives the saved friend name, else their own, else Unknown device", () => {
    expect(shownName({ name: "Ben", identity: "id-b" }, friends)).toBe("Benny");
    expect(shownName({ name: "Ben", identity: "id-x" }, friends)).toBe("Ben");
    expect(shownName({ name: "Ben" }, friends)).toBe("Ben");
    expect(shownName({ name: "" }, friends)).toBe(copy("people.unknown_device"));
  });
});

describe("an album handed on", () => {
  it("carries the name of the Admin who left onto the Admin's row", () => {
    const s = status("member");
    s.members[1] = { ...s.members[1], handedBy: "Ada" };
    const people = buildPeople(s, [], {}, { now: NOW }).people;
    expect(people.find((p) => p.admin)?.handedBy).toBe("Ada");
    expect(people.filter((p) => p.handedBy !== undefined)).toHaveLength(1);
  });
});

describe("addAsksOf", () => {
  const status = (role: string) =>
    ({
      folder: { id: "f1", role },
      members: [
        { key: "me", name: "Ada" },
        { key: "k1", name: "Ben", identity: "id1", viewer: true, askedToAdd: 9 },
        { key: "k2", name: "Cy", viewer: true },
        { key: "k3", name: "Dee", askedToAdd: 1 },
        { key: "k4", name: "", viewer: true, askedToAdd: 2 },
      ],
    }) as unknown as SyncStatus;

  it("lists the Viewers who asked, in member order, a saved friend name first", () => {
    expect(addAsksOf(status("creator"), { id1: "Benny" })).toEqual([
      { key: "k1", name: "Benny", askedAt: 9 },
      { key: "k4", name: "Unknown device", askedAt: 2 },
    ]);
  });

  it("only the Admin gets any", () => {
    expect(addAsksOf(status("member"), {})).toEqual([]);
    expect(addAsksOf(status("reader"), {})).toEqual([]);
  });
});

describe("buildPeople asks", () => {
  it("a put-away flag on a member who is not a Viewer reads no ask", () => {
    const members = {
      folder: { id: "f1", role: "creator" },
      members: [
        { key: "me", name: "Ada" },
        { key: "k5", name: "Fay", askPutAway: true },
      ],
    } as unknown as SyncStatus;
    const [, fay] = buildPeople(members, [], {}, { now: NOW }).people;
    expect(fay?.ask).toBeUndefined();
  });

  it("a non-Admin reads no ask on any row", () => {
    const members = {
      folder: { id: "f1", role: "member" },
      members: [
        { key: "me", name: "Ada" },
        { key: "k1", name: "Ben", viewer: true, askedToAdd: 9 },
        { key: "k2", name: "Cy", viewer: true, askPutAway: true },
      ],
    } as unknown as SyncStatus;
    const [, benRow, cyRow] = buildPeople(members, [], {}, { now: NOW }).people;
    expect([benRow?.ask, cyRow?.ask]).toEqual([undefined, undefined]);
  });

  it("marks a Viewer's waiting ask and a put-away one, and no one else's", () => {
    const members = {
      folder: { id: "f1", role: "creator" },
      members: [
        { key: "me", name: "Ada" },
        { key: "k1", name: "Ben", viewer: true, askedToAdd: 9 },
        { key: "k2", name: "Cy", viewer: true, askPutAway: true },
        { key: "k3", name: "Dee", askedToAdd: 1 },
        { key: "k4", name: "Eve", viewer: true },
      ],
    } as unknown as SyncStatus;
    const [, ben, cyRow, deeRow, eveRow] = buildPeople(members, [], {}, { now: NOW }).people;
    expect([ben?.ask, ben?.askedAt]).toEqual(["asking", 9]);
    expect([cyRow?.ask, cyRow?.askedAt]).toEqual(["putAway", undefined]);
    expect(deeRow?.ask).toBeUndefined();
    expect(eveRow?.ask).toBeUndefined();
  });
});

describe("invitePeopleLine", () => {
  const offer = (count: number, ...people: { name: string; identity?: string }[]) => ({
    code: "o1",
    owner: "ada-id",
    ownerName: "Ada",
    albumName: "Trip",
    others: { count, people },
  });
  const named = (...names: string[]) => names.map((name) => ({ name }));
  const words = (o: Parameters<typeof invitePeopleLine>[0], friends = {}) => {
    const line = invitePeopleLine(o, friends);
    if (line === undefined) return undefined;
    const host = document.createElement("div");
    render(line, host);
    return host.textContent?.trim();
  };

  it("says nothing without people", () => {
    const { others: _, ...bare } = offer(0);
    expect(words(bare)).toBeUndefined();
    expect(words(offer(1))).toBeUndefined();
    expect(words(offer(1, { name: "", identity: "x" }))).toBeUndefined();
  });

  it("words one, two, three and many", () => {
    expect(words(offer(1, ...named("Cara")))).toBe("With Cara");
    expect(words(offer(2, ...named("Cara", "Nils")))).toBe("With Cara and Nils");
    expect(words(offer(3, ...named("Cara", "Nils", "Bo")))).toBe("With Cara, Nils and Bo");
    expect(words(offer(4, ...named("Cara", "Nils", "Bo", "Cy")))).toBe(
      "With Cara, Nils and 2 more",
    );
    expect(words(offer(13, ...named("Cara", "Nils", "Bo")))).toBe("With Cara, Nils and 11 more");
  });

  it("puts saved friends first under your names for them, keeping the rest in order", () => {
    const people = [{ name: "Cara" }, { name: "Nils", identity: "n" }, { name: "", identity: "b" }];
    expect(words(offer(2, ...people.slice(0, 2)), { n: "Nils B" })).toBe("With Nils B and Cara");
    expect(words(offer(3, ...people), { b: "Bo" })).toBe("With Bo, Cara and Nils");
  });

  it("counts people it cannot name, and says nothing with only one name for several", () => {
    expect(words(offer(2, ...named("", "Cara", "Nils")))).toBe("With Cara and Nils");
    expect(words(offer(3, ...named("Cara", "", "Nils")))).toBe("With Cara, Nils and 1 more");
    expect(words(offer(2, ...named("Cara")))).toBeUndefined();
    expect(words(offer(9, ...named("Cara", "")))).toBeUndefined();
  });
});
