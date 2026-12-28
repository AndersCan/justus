import { describe, expect, test, vi, beforeEach } from "vite-plus/test";
import { onOutput } from "@mantaq/sugar";
import { people, peopleActor, peopleBusy, peopleMachine, peopleViewModel } from "./people-machine";
import { gateway } from "../gateway";

const mock = gateway as any;

vi.mock("../gateway", () => ({
  gateway: {
    removeMember: vi.fn(),
    makeMember: vi.fn(),
    makeViewer: vi.fn(),
    takeBackOffer: vi.fn(),
    putAskAway: vi.fn(),
    requests: vi.fn().mockResolvedValue([null, { requests: [] }]),
    respond: vi.fn(),
    logs: { view: vi.fn(), clear: vi.fn() },
  },
}));

beforeEach(() => {
  mock.makeMember.mockReset().mockResolvedValue([null, { ok: true }]);
  mock.makeViewer.mockReset().mockResolvedValue([null, { ok: true }]);
  mock.removeMember.mockReset().mockResolvedValue([null, { ok: true }]);
  mock.putAskAway.mockReset().mockResolvedValue([null, { ok: true }]);
  people.close();
});

describe("people machine", () => {
  test("opens and closes the sheet", () => {
    people.open();
    expect(peopleActor.snapshot().path[0]).toBe("showingPeople");
    people.close();
    expect(peopleActor.snapshot().path[0]).toBe("peopleSheetClosed");
  });

  test("opening the invite shows the link; the time and the QR code can be shown, and back to the link", () => {
    people.open();
    const parts: unknown[] = [];
    people.openInvite();
    parts.push(peopleActor.snapshot().context.invitePart);
    people.showInvitePart("time");
    parts.push(peopleActor.snapshot().context.invitePart);
    people.showInvitePart("qr");
    parts.push(peopleActor.snapshot().context.invitePart);
    people.showInvitePart("link");
    parts.push(peopleActor.snapshot().context.invitePart);
    expect(parts).toEqual(["link", "time", "qr", "link"]);
    expect(peopleActor.snapshot().path[0]).toBe("showingPeople");
  });

  test("a part shown while the invite sheet is closed does nothing", () => {
    people.open();
    people.showInvitePart("qr");
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
    people.openInvite();
    people.closeInvite();
    people.showInvitePart("time");
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
  });

  test("the invite sheet opens and closes, and takes the QR code with it", () => {
    people.open();
    people.openInvite();
    people.showInvitePart("qr");
    expect(peopleActor.snapshot().context).toMatchObject({ invitePart: "qr" });
    people.closeInvite();
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
  });

  test("a link that was not copied is kept until one is copied or the invite sheet opens again", () => {
    const uncopied = () => peopleActor.snapshot().context.uncopiedEndsAt;
    people.open();
    people.openInvite();
    people.linkNotCopied(1000);
    expect(uncopied()).toBe(1000);
    people.linkCopied();
    expect(uncopied()).toBeUndefined();
    people.linkNotCopied(2000);
    people.closeInvite();
    people.openInvite();
    expect(uncopied()).toBeUndefined();
  });

  test("leaving the page closes the invite sheet, so it is not open on the next visit", () => {
    people.open();
    people.openInvite();
    people.showInvitePart("time");
    people.close();
    people.open();
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
  });

  test("the invite sheet closes while a member is still being removed", async () => {
    people.open();
    people.openInvite();
    people.remove("f1", "k1");
    expect(peopleActor.snapshot().path[0]).toBe("removingMember");
    people.closeInvite();
    expect(peopleActor.snapshot().context.invitePart).toBeUndefined();
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(mock.removeMember).toHaveBeenCalledWith("f1", "k1");
  });

  test("the invite, its time and its QR code open while a member is still being removed", async () => {
    let finish!: (r: [unknown, unknown]) => void;
    mock.removeMember.mockReturnValueOnce(new Promise((r) => (finish = r)));
    people.open();
    people.remove("f1", "k1");
    expect(peopleActor.snapshot().path[0]).toBe("removingMember");
    const parts: unknown[] = [];
    people.openInvite();
    parts.push(peopleActor.snapshot().context.invitePart);
    people.showInvitePart("time");
    parts.push(peopleActor.snapshot().context.invitePart);
    people.showInvitePart("qr");
    parts.push(peopleActor.snapshot().context.invitePart);
    expect(parts).toEqual(["link", "time", "qr"]);
    expect(peopleActor.snapshot().path[0]).toBe("removingMember");
    finish([null, { ok: true }]);
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
  });

  test("removing a member returns to the open sheet", async () => {
    people.open();
    people.remove("f1", "k1");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(mock.removeMember).toHaveBeenCalledWith("f1", "k1");
  });

  test("a failed removal keeps the sheet open with the error", async () => {
    mock.removeMember.mockResolvedValue([new Error("not the Admin"), null]);
    people.open();
    people.remove("f1", "k1");
    await vi.waitFor(() => expect(peopleActor.snapshot().context.error).toBe("not the Admin"));
    expect(peopleActor.snapshot().path[0]).toBe("couldNotRemoveMember");
  });
});

describe("letting a Viewer add photos", () => {
  test("success returns to the open sheet", async () => {
    people.open();
    people.letViewerAddPhotos("f1", "k1");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(mock.makeMember).toHaveBeenCalledWith("f1", "k1");
  });

  test("an already-enrolled error counts as success", async () => {
    mock.makeMember.mockResolvedValue([new Error("Member already enrolled"), null]);
    people.open();
    people.letViewerAddPhotos("f1", "k1");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(peopleActor.snapshot().context.error).toBeNull();
  });

  test("a failure keeps the sheet open with the error", async () => {
    mock.makeMember.mockResolvedValue([new Error("not the Admin"), null]);
    people.open();
    people.letViewerAddPhotos("f1", "k1");
    await vi.waitFor(() => expect(peopleActor.snapshot().context.error).toBe("not the Admin"));
    expect(peopleActor.snapshot().path[0]).toBe("couldNotLetViewerAddPhotos");
  });

  test("the view model is busy while saving", () => {
    const actor = peopleMachine.create({
      gateway: { makeMember: () => new Promise(() => {}) } as any,
    });
    actor.send({ type: "OPEN" } as never);
    actor.send({
      type: "LET_VIEWER_ADD_PHOTOS",
      payload: { folderId: "f1", memberKey: "k" },
    } as never);
    const vm = peopleViewModel(actor.snapshot(), {
      status: null,
      requests: [],
      friends: {},
      presence: { now: 0 },
    });
    expect(actor.snapshot().path[0]).toBe("lettingViewerAddPhotos");
    expect(vm.busy).toBe(true);
  });
});

describe("letting a Viewer add photos from the album page", () => {
  type Result = [unknown, unknown];
  function fromClosedSheet() {
    let answer!: (r: Result) => void;
    const actor = peopleMachine.create({
      gateway: { makeMember: () => new Promise<Result>((r) => (answer = r)) } as any,
    });
    const outputs: { type: string; payload?: unknown }[] = [];
    onOutput(actor, (e) => outputs.push(e));
    const send = (type: string, payload?: unknown) => (actor as any).send({ type, payload });
    const ask = () =>
      send("LET_VIEWER_ADD_PHOTOS", { folderId: "f1", memberKey: "k1", name: "Ben" });
    ask();
    return { actor, outputs, send, ask, answer: (r: Result) => answer(r) };
  }
  const settles = (actor: ReturnType<typeof peopleMachine.create>, name: string) =>
    vi.waitFor(() => expect(actor.snapshot().path[0]).toBe(name));

  test("success keeps the sheet closed and names who", async () => {
    const t = fromClosedSheet();
    expect(t.actor.snapshot().path[0]).toBe("lettingViewerAddPhotos");
    t.answer([null, { ok: true }]);
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs).toEqual([
      expect.objectContaining({ type: "VIEWER_LET_ADD_PHOTOS", payload: { name: "Ben" } }),
    ]);
  });

  test("a failure keeps the sheet closed, tells the view which album and who, and can be retried", async () => {
    const t = fromClosedSheet();
    t.answer([new Error("not the Admin"), null]);
    await settles(t.actor, "peopleSheetClosed");
    expect(t.actor.snapshot().context).toMatchObject({ pending: null, error: null });
    expect(t.outputs).toEqual([
      expect.objectContaining({
        type: "ALBUM_PAGE_LET_FAILED",
        payload: { folderId: "f1", name: "Ben" },
      }),
    ]);
    t.ask();
    expect(t.actor.snapshot().path[0]).toBe("lettingViewerAddPhotos");
  });

  test("a sheet opened while saving stays open once saved, and asks for join requests", async () => {
    const t = fromClosedSheet();
    t.send("OPEN");
    expect(t.outputs.map((o) => o.type)).toEqual(["SHEET_OPENED"]);
    t.answer([null, { ok: true }]);
    await settles(t.actor, "showingPeople");
    expect(t.outputs.at(-1)).toMatchObject({ payload: { name: "Ben" } });
  });

  test("a sheet opened and closed again while saving: a failure is still told on the album page", async () => {
    const t = fromClosedSheet();
    t.send("OPEN");
    t.send("CLOSE");
    t.answer([new Error("disk full"), null]);
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs.at(-1)).toMatchObject({
      type: "ALBUM_PAGE_LET_FAILED",
      payload: { folderId: "f1", name: "Ben" },
    });
  });

  test("a Sharing row's change, with the sheet closed while it saves: a failure is told on the album page", async () => {
    const t = fromClosedSheet();
    t.answer([null, { ok: true }]);
    await settles(t.actor, "peopleSheetClosed");
    t.send("OPEN");
    t.ask();
    t.send("OPEN_INVITE");
    t.send("SHOW_INVITE_PART", { part: "qr" });
    t.send("CLOSE");
    expect(t.actor.snapshot().context.invitePart).toBeUndefined();
    t.answer([new Error("disk full"), null]);
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs.at(-1)).toMatchObject({
      type: "ALBUM_PAGE_LET_FAILED",
      payload: { folderId: "f1", name: "Ben" },
    });
  });

  test("OPEN while the open sheet's own change saves does nothing", async () => {
    const t = fromClosedSheet();
    t.send("OPEN");
    t.send("OPEN");
    expect(t.outputs.map((o) => o.type)).toEqual(["SHEET_OPENED"]);
  });
});

describe("people factory", () => {
  const send = (actor: ReturnType<typeof peopleMachine.create>, type: string, payload?: unknown) =>
    (actor as any).send({ type, payload });

  function build(
    removeMember: (folderId: string, memberKey: string) => Promise<[unknown, unknown]>,
  ) {
    const actor = peopleMachine.create({ gateway: { removeMember } as any });
    const outputs: string[] = [];
    onOutput(actor, (e) => outputs.push(e.type));
    return { actor, outputs };
  }

  test("opening emits sheetOpened and closing hides the sheet", () => {
    const { actor, outputs } = build(async () => [null, {}]);
    send(actor, "OPEN");
    expect(actor.snapshot().path[0]).toBe("showingPeople");
    expect(outputs).toEqual(["SHEET_OPENED"]);
    send(actor, "CLOSE");
    expect(actor.snapshot().path[0]).toBe("peopleSheetClosed");
  });

  test("making a Viewer tells the view who", async () => {
    const makeViewer = vi.fn().mockResolvedValue([null, {}]);
    const actor = peopleMachine.create({ gateway: { makeViewer } as any });
    const outputs: string[] = [];
    onOutput(actor, (e) => outputs.push(e.type));
    send(actor, "OPEN");
    send(actor, "MAKE_VIEWER", { folderId: "f", memberKey: "k" });
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("showingPeople"));
    expect(outputs.at(-1)).toBe("MEMBER_MADE_VIEWER");
  });

  test("removing tells the view who", async () => {
    const removeMember = vi.fn().mockResolvedValue([null, {}]);
    const actor = peopleMachine.create({ gateway: { removeMember } as any });
    const outputs: string[] = [];
    onOutput(actor, (e) => outputs.push(e.type));
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f", memberKey: "k" });
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("showingPeople"));
    expect(outputs.at(-1)).toBe("MEMBER_REMOVED");
  });

  test("a failed removal tells nobody", async () => {
    const removeMember = vi.fn().mockResolvedValue([{ message: "x" }, null]);
    const actor = peopleMachine.create({ gateway: { removeMember } as any });
    const outputs: string[] = [];
    onOutput(actor, (e) => outputs.push(e.type));
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f", memberKey: "k" });
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("couldNotRemoveMember"));
    expect(outputs).not.toContain("MEMBER_REMOVED");
    expect(
      peopleViewModel(actor.snapshot(), {
        status: null,
        requests: [],
        friends: {},
        presence: { now: 0 },
      }).isRemoveFailed,
    ).toBe(true);
  });

  test("a failed Viewer change tells nobody", async () => {
    const makeViewer = vi.fn().mockResolvedValue([{ message: "x" }, null]);
    const actor = peopleMachine.create({ gateway: { makeViewer } as any });
    const outputs: string[] = [];
    onOutput(actor, (e) => outputs.push(e.type));
    send(actor, "OPEN");
    send(actor, "MAKE_VIEWER", { folderId: "f", memberKey: "k" });
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("couldNotMakeViewer"));
    expect(outputs).not.toContain("MEMBER_MADE_VIEWER");
    expect(
      peopleViewModel(actor.snapshot(), {
        status: null,
        requests: [],
        friends: {},
        presence: { now: 0 },
      }).isRemoveFailed,
    ).toBe(false);
  });

  test("removed returns to the open sheet", async () => {
    const removeMember = vi.fn().mockResolvedValue([null, {}]);
    const { actor } = build(removeMember);
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f1", memberKey: "k1" });
    expect(actor.snapshot().path[0]).toBe("removingMember");
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("showingPeople"));
    expect(removeMember).toHaveBeenCalledWith("f1", "k1");
    expect(actor.snapshot().context.error).toBeNull();
  });

  test("removeFailed keeps the sheet open with the error, and reopening clears it", async () => {
    const { actor } = build(async () => [new Error("not the Admin"), null]);
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f1", memberKey: "k1" });
    await vi.waitFor(() => expect(actor.snapshot().context.error).toBe("not the Admin"));
    expect(actor.snapshot().path[0]).toBe("couldNotRemoveMember");
    send(actor, "CLOSE");
    send(actor, "OPEN");
    expect(actor.snapshot().context.error).toBeNull();
  });

  test("from couldNotRemoveMember, the invite QR code shows and REMOVE_MEMBER tries again", async () => {
    const { actor } = build(async () => [new Error("not the Admin"), null]);
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f1", memberKey: "k1" });
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("couldNotRemoveMember"));
    send(actor, "OPEN_INVITE");
    send(actor, "SHOW_INVITE_PART", { part: "qr" });
    expect(actor.snapshot().context.invitePart).toBe("qr");
    send(actor, "REMOVE_MEMBER", { folderId: "f1", memberKey: "k1" });
    expect(actor.snapshot().path[0]).toBe("removingMember");
    expect(actor.snapshot().context.error).toBeNull();
    await vi.waitFor(() => expect(actor.snapshot().path[0]).toBe("couldNotRemoveMember"));
  });

  test("a rejected removal is a failure, not a crash", async () => {
    const { actor } = build(() => Promise.reject(new Error("offline")));
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f1", memberKey: "k1" });
    await vi.waitFor(() => expect(actor.snapshot().context.error).toBe("offline"));
  });

  test("closing while removing is ignored", () => {
    const { actor } = build(() => new Promise(() => {}));
    send(actor, "OPEN");
    send(actor, "REMOVE_MEMBER", { folderId: "f1", memberKey: "k1" });
    send(actor, "CLOSE");
    expect(actor.snapshot().path[0]).toBe("removingMember");
  });
});

describe("peopleViewModel", () => {
  const status = {
    name: "Ann",
    folder: { id: "f1", role: "creator" },
    members: [{ key: "me", name: "Ann", admin: true, connected: true }],
  } as any;
  const deps = { status, requests: [], friends: {}, presence: { now: 0 } };

  test("closed, from the initial snapshot", () => {
    const actor = peopleMachine.create({ gateway: {} as any });
    const vm = peopleViewModel(actor.snapshot(), deps);
    expect(vm.open).toBe(false);
    expect(vm.busy).toBe(false);
    expect(vm.error).toBeNull();
    expect(vm.isAdmin).toBe(true);
    expect(vm.myName).toBe("Ann");
    expect(vm.folder).toBe(status.folder);
  });

  test("open, then removing, with no status", () => {
    const actor = peopleMachine.create({
      gateway: { removeMember: () => new Promise(() => {}) } as any,
    });
    actor.send({ type: "OPEN" } as never);
    expect(peopleViewModel(actor.snapshot(), { ...deps, status: null }).open).toBe(true);
    actor.send({ type: "REMOVE_MEMBER", payload: { folderId: "f1", memberKey: "k" } } as never);
    const vm = peopleViewModel(actor.snapshot(), { ...deps, status: null });
    expect(vm.busy).toBe(true);
    expect(vm.isAdmin).toBe(false);
    expect(vm.folder).toBeNull();
    expect(vm.myName).toBe("");
  });
});

describe("making a Collaborator a Viewer", () => {
  test("MAKE_VIEWER calls makeViewer and returns to the open sheet", async () => {
    people.open();
    people.makeViewer("f1", "k1");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(mock.makeViewer).toHaveBeenCalledWith("f1", "k1");
  });

  test("a failure lands in couldNotMakeViewer with the message", async () => {
    mock.makeViewer.mockResolvedValue([
      new Error("Only the Admin can make someone a Viewer"),
      null,
    ]);
    people.open();
    people.makeViewer("f1", "k1");
    await vi.waitFor(() =>
      expect(peopleActor.snapshot().context.error).toBe("Only the Admin can make someone a Viewer"),
    );
    expect(peopleActor.snapshot().path[0]).toBe("couldNotMakeViewer");
  });

  test("busy while makingViewer", () => {
    const actor = peopleMachine.create({
      gateway: { makeViewer: () => new Promise(() => {}) } as any,
    });
    actor.send({ type: "OPEN" } as never);
    actor.send({ type: "MAKE_VIEWER", payload: { folderId: "f1", memberKey: "k" } } as never);
    const vm = peopleViewModel(actor.snapshot(), {
      status: null,
      requests: [],
      friends: {},
      presence: { now: 0 },
    });
    expect(actor.snapshot().path[0]).toBe("makingViewer");
    expect(vm.busy).toBe(true);
  });
});

describe("taking back a friend's invite", () => {
  const outputs: string[] = [];
  const watchOutputs = (actor: Parameters<typeof onOutput>[0]) =>
    onOutput(actor, (e) => outputs.push(`${e.type}:${JSON.stringify(e.payload)}`));

  beforeEach(() => {
    outputs.length = 0;
    mock.takeBackOffer = vi.fn().mockResolvedValue([null, { ok: true }]);
  });

  test("calls takeBackOffer, returns to the sheet and says whose invite went", async () => {
    watchOutputs(peopleActor);
    people.open();
    people.takeBackInvite("f1", "k1", "Sam");
    expect(peopleActor.snapshot().path[0]).toBe("takingBackInvite");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(mock.takeBackOffer).toHaveBeenCalledWith("f1", "k1");
    expect(outputs.filter((o) => o.startsWith("INVITE_WITHDRAWN"))).toEqual([
      'INVITE_WITHDRAWN:{"name":"Sam"}',
    ]);
  });

  test("works while the sheet is closed", async () => {
    people.takeBackInvite("f1", "k1", "Sam");
    await vi.waitFor(() => expect(mock.takeBackOffer).toHaveBeenCalled());
  });

  test("an invite that is already gone finishes quietly", async () => {
    mock.takeBackOffer.mockResolvedValue([
      Object.assign(new Error("This invite was taken back"), { code: "justus.photos/offer-gone" }),
      null,
    ]);
    const before = outputs.length;
    people.open();
    people.takeBackInvite("f1", "k1", "Sam");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(peopleActor.snapshot().context.error).toBeNull();
    expect(outputs.slice(before).some((o) => o.startsWith("INVITE_WITHDRAWN"))).toBe(false);
  });

  test("another error lands in couldNotTakeBackInvite, away from the Members error", async () => {
    mock.takeBackOffer.mockResolvedValue([new Error("boom"), null]);
    people.open();
    people.takeBackInvite("f1", "k1", "Sam");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("couldNotTakeBackInvite"));
    const vm = peopleViewModel(peopleActor.snapshot(), {
      status: null,
      requests: [],
      friends: {},
      presence: { now: 0 },
    });
    expect(vm.takeBackError).toBe("boom");
    expect(vm.error).toBeNull();
    people.takeBackInvite("f1", "k1", "Sam");
    expect(peopleActor.snapshot().path[0]).toBe("takingBackInvite");
  });

  test("CLOSE works after a failure, and busy while taking back", async () => {
    const actor = peopleMachine.create({
      gateway: { takeBackOffer: () => new Promise(() => {}) } as any,
    });
    actor.send({
      type: "TAKE_BACK_INVITE",
      payload: { folderId: "f", identity: "k", name: "" },
    } as never);
    const vm = peopleViewModel(actor.snapshot(), {
      status: null,
      requests: [],
      friends: {},
      presence: { now: 0 },
    });
    expect(vm.busy).toBe(true);
    mock.takeBackOffer.mockResolvedValue([new Error("boom"), null]);
    people.takeBackInvite("f1", "k1", "Sam");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("couldNotTakeBackInvite"));
    people.close();
    expect(peopleActor.snapshot().path[0]).toBe("peopleSheetClosed");
  });
});

describe("putting a Viewer's ask away", () => {
  type Result = [unknown, unknown];
  const ask = { memberKey: "k1", askedAt: 2, name: "Ben" };
  function machine(putAway: () => Promise<Result>) {
    const calls: unknown[][] = [];
    const actor = peopleMachine.create({
      gateway: {
        putAskAway: (...args: unknown[]) => {
          calls.push(args);
          return putAway();
        },
      } as any,
    });
    const outputs: { type: string; payload?: unknown }[] = [];
    onOutput(actor, (e) => outputs.push(e));
    const send = (type: string, payload?: unknown) => (actor as any).send({ type, payload });
    return { actor, calls, outputs, send };
  }
  const settles = (actor: ReturnType<typeof peopleMachine.create>, name: string) =>
    vi.waitFor(() => expect(actor.snapshot().path[0]).toBe(name));
  const ok = async (): Promise<Result> => [null, { ok: true }];

  test("from the album page: saved, the sheet stays closed and the view is told who", async () => {
    const t = machine(ok);
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    await settles(t.actor, "peopleSheetClosed");
    expect(t.calls).toEqual([["f1", { memberKey: "k1", askedAt: 2 }]]);
    expect(t.outputs.filter((o) => o.type === "ASK_PUT_AWAY")).toEqual([
      expect.objectContaining({ payload: { folderId: "f1", name: "Ben" } }),
    ]);
  });

  test("from the open sheet: saved, the sheet stays open", async () => {
    const t = machine(ok);
    t.send("OPEN");
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    await settles(t.actor, "showingPeople");
    expect(t.outputs.filter((o) => o.type === "ASK_PUT_AWAY")).toEqual([
      expect.objectContaining({ payload: { folderId: "f1", name: "Ben" } }),
    ]);
  });

  test("the sheet closed while the ask is being put away ends closed once saved", async () => {
    let answer: ((r: Result) => void) | undefined;
    const t = machine(() => new Promise<Result>((r) => (answer = r)));
    t.send("OPEN");
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    t.send("CLOSE");
    await vi.waitFor(() => expect(answer).toBeDefined());
    answer?.([null, { ok: true }]);
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs.filter((o) => o.type === "ASK_PUT_AWAY")).toHaveLength(1);
  });

  test("the sheet opened while the ask is being put away asks for the latest join requests", async () => {
    let answer: ((r: Result) => void) | undefined;
    const t = machine(() => new Promise<Result>((r) => (answer = r)));
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    t.send("OPEN");
    expect(t.outputs.map((o) => o.type)).toEqual(["SHEET_OPENED"]);
    await vi.waitFor(() => expect(answer).toBeDefined());
    answer?.([null, { ok: true }]);
    await settles(t.actor, "showingPeople");
  });

  test("an ask already gone is saved quietly", async () => {
    const t = machine(async () => [
      Object.assign(new Error("gone"), { code: "justus.photos/ask-gone" }),
      null,
    ]);
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs.filter((o) => o.type.startsWith("ASK_"))).toEqual([]);
  });

  test("a failure goes back where it came from and the view is told who", async () => {
    const t = machine(async () => [new Error("disk full"), null]);
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs.filter((o) => o.type === "ASK_NOT_PUT_AWAY")).toEqual([
      expect.objectContaining({ payload: { folderId: "f1", name: "Ben" } }),
    ]);
  });

  test("a rejected save is a failure, not a crash", async () => {
    const t = machine(() => Promise.reject(new Error("boom")));
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    await settles(t.actor, "peopleSheetClosed");
    expect(t.outputs.filter((o) => o.type === "ASK_NOT_PUT_AWAY")).toEqual([
      expect.objectContaining({ payload: { folderId: "f1", name: "Ben" } }),
    ]);
  });

  test("the people are busy while the ask is being put away", () => {
    const t = machine(() => new Promise<Result>(() => {}));
    t.send("PUT_ASK_AWAY", { folderId: "f1", ...ask });
    expect(peopleBusy(t.actor.snapshot())).toBe(true);
  });
});

describe("Not now after another change", () => {
  test("a failed Remove's error is gone once Not now is saved", async () => {
    mock.removeMember.mockResolvedValue([new Error("disk full"), null]);
    people.open();
    people.remove("f1", "k2");
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("couldNotRemoveMember"));
    people.putAskAway("f1", { memberKey: "k1", askedAt: 2, name: "Ben" });
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).toBe("showingPeople"));
    expect(peopleActor.snapshot().context.error).toBeNull();
  });

  test("Not now from the album page, then People while it saves: the sheet is open once saved, and Remove there still runs", async () => {
    let answer!: (r: unknown) => void;
    mock.putAskAway.mockReturnValue(new Promise((r) => (answer = r)));
    people.putAskAway("f1", { memberKey: "k1", askedAt: 2, name: "Ben" });
    people.open();
    answer([null, { ok: true }]);
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).not.toBe("puttingAskAway"));
    expect(peopleActor.snapshot().path[0]).toBe("showingPeople");
    people.remove("f1", "k2");
    expect(mock.removeMember).toHaveBeenCalledWith("f1", "k2");
  });

  test("a failed Not now from the open sheet leaves the sheet open", async () => {
    mock.putAskAway.mockResolvedValue([new Error("disk full"), null]);
    people.open();
    people.putAskAway("f1", { memberKey: "k1", askedAt: 2, name: "Ben" });
    await vi.waitFor(() => expect(peopleActor.snapshot().path[0]).not.toBe("puttingAskAway"));
    expect(peopleActor.snapshot().path[0]).toBe("showingPeople");
  });
});
