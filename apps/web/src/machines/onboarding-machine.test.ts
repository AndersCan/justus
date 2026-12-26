import { describe, expect, test, vi, beforeEach } from "vite-plus/test";
import { onOutput } from "@mantaq/sugar";
import {
  onboardingViewModel,
  showsAppNav,
  INTRO_CARD_COUNT,
  onboardingMachine,
  onboarding,
  onboardingActor,
} from "./onboarding-machine";
import { foldersActor } from "./folders-machine";
import { gateway } from "../gateway";

const mock = gateway as any;
const vm = (userName = "") => onboardingViewModel(onboardingActor.snapshot(), userName);
const userName = () => foldersActor.snapshot().context.userName;

vi.mock("../gateway", () => ({
  gateway: {
    setName: vi.fn(),
    lock: { setEnabled: vi.fn(), status: vi.fn() },
    logs: { view: vi.fn(), clear: vi.fn() },
  },
}));

beforeEach(() => {
  mock.setName.mockReset().mockResolvedValue([null, { name: "Maya" }]);
});

describe("onboarding machine", () => {
  test("steps through the intro cards, then reaches the profile", () => {
    expect(onboarding.state()).toBe("showingIntroCards");
    onboarding.next();
    expect(vm().card).toBe(1);
    onboarding.back();
    expect(vm().card).toBe(0);
    for (let i = 0; i < INTRO_CARD_COUNT; i++) onboarding.next();
    expect(onboarding.state()).toBe("askingForName");
  });

  test("there are three intro cards", () => expect(INTRO_CARD_COUNT).toBe(3));

  test("back from the profile returns to the card the person left from", () => {
    onboarding.back();
    expect(onboarding.state()).toBe("showingIntroCards");
    expect(vm().card).toBe(INTRO_CARD_COUNT - 1);
    onboarding.skip();
    expect(onboarding.state()).toBe("askingForName");
  });

  test("the profile field is not prefilled with the generated phone name", () => {
    expect(vm("Quiet Otter").draftName).toBe("");
  });

  test("typing on the profile step updates the draft the preview reads", () => {
    expect(vm().draftName).toBe("");
    onboarding.editName("Maya Lin");
    expect(vm().draftName).toBe("Maya Lin");
    expect(onboarding.state()).toBe("askingForName");
  });

  test("a failed save stays on the profile with the error", async () => {
    mock.setName.mockResolvedValue([new Error("disk full"), null]);
    onboarding.editName("Maya");
    onboarding.saveProfile();
    await vi.waitFor(() => expect(onboarding.state()).toBe("askingForName"));
    expect(vm().error).toBe("disk full");
  });

  test("saving the profile stores the name and moves to the choice", async () => {
    onboarding.editName("  Maya ");
    onboarding.saveProfile();
    await vi.waitFor(() => expect(onboarding.state()).toBe("choosingCreateOrJoin"));
    expect(mock.setName).toHaveBeenLastCalledWith("Maya");
    expect(userName()).toBe("Maya");
  });
});

describe("onboarding actor factory", () => {
  const send = (actor: { send(e: never): unknown }, type: string, payload?: unknown) =>
    actor.send({ type, payload } as never);

  function setup(setName = vi.fn().mockResolvedValue([null, { name: "Maya" }])) {
    const actor = onboardingMachine.create({ gateway: { setName } as any });
    const outputs: { type: string; payload?: any }[] = [];
    onOutput(actor, (e) => outputs.push(e as any));
    return { actor, setName, outputs };
  }

  test("a next past the last card reaches the profile", () => {
    const { actor } = setup();
    for (let i = 0; i < INTRO_CARD_COUNT - 1; i++) send(actor, "NEXT");
    expect(actor.state.name).toBe("showingIntroCards");
    expect(actor.snapshot().context.card).toBe(INTRO_CARD_COUNT - 1);
    send(actor, "NEXT");
    expect(actor.state.name).toBe("askingForName");
  });

  test("back on the first card stays put", () => {
    const { actor } = setup();
    send(actor, "BACK");
    expect(actor.state.name).toBe("showingIntroCards");
    expect(actor.snapshot().context.card).toBe(0);
  });

  test("back from the profile returns to the card the person left from", () => {
    const skipped = setup().actor;
    send(skipped, "SKIP");
    send(skipped, "BACK");
    expect(skipped.state.name).toBe("showingIntroCards");
    expect(skipped.snapshot().context.card).toBe(0);

    const second = setup().actor;
    send(second, "NEXT");
    send(second, "SKIP");
    send(second, "BACK");
    expect(second.snapshot().context.card).toBe(1);

    const last = setup().actor;
    for (let i = 0; i < INTRO_CARD_COUNT; i++) send(last, "NEXT");
    expect(last.state.name).toBe("askingForName");
    send(last, "BACK");
    expect(last.state.name).toBe("showingIntroCards");
    expect(last.snapshot().context.card).toBe(INTRO_CARD_COUNT - 1);
  });

  test("typing updates the draft", () => {
    const { actor } = setup();
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya Lin" });
    expect(actor.snapshot().context.draftName).toBe("Maya Lin");
  });

  test("an empty name fails without calling the port", async () => {
    const { actor, setName } = setup();
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "   " });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
    expect(actor.state.name).toBe("askingForName");
    expect(actor.snapshot().context.error).toBe("Type a name to continue.");
    expect(setName).not.toHaveBeenCalled();
  });

  test("a save failure stays on the profile with the error", async () => {
    const { actor } = setup(vi.fn().mockResolvedValue([new Error("disk full"), null]));
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
    expect(actor.state.name).toBe("askingForName");
    expect(actor.snapshot().context.error).toBe("disk full");
  });

  test("a save moves to choose and emits the saved name", async () => {
    const { actor, setName, outputs } = setup();
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "  Maya " });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
    expect(setName).toHaveBeenCalledWith("Maya");
    expect(actor.state.name).toBe("choosingCreateOrJoin");
    expect(actor.snapshot().done).toBe(true);
    expect(outputs.map((o) => [o.type, o.payload])).toEqual([["NAME_SEEN", { name: "Maya" }]]);
  });

  test("a retry clears the earlier error", async () => {
    const setName = vi
      .fn()
      .mockResolvedValueOnce([new Error("disk full"), null])
      .mockResolvedValueOnce([null, { name: "Maya" }]);
    const { actor } = setup(setName);
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    expect(actor.snapshot().context.error).toBeNull();
    await actor.settled();
    expect(actor.state.name).toBe("choosingCreateOrJoin");
  });
});

describe("onboarding App lock offer", () => {
  const send = (actor: { send(e: never): unknown }, type: string, payload?: unknown) =>
    actor.send({ type, payload } as never);

  function setup(setEnabled = vi.fn().mockResolvedValue([null, { enabled: true }])) {
    const setName = vi.fn().mockResolvedValue([null, { name: "Maya" }]);
    const actor = onboardingMachine.create({ gateway: { setName, lock: { setEnabled } } as any });
    const outputs: { type: string; payload?: any }[] = [];
    onOutput(actor, (e) => outputs.push(e as any));
    return { actor, setEnabled, outputs };
  }
  const saveName = async (actor: ReturnType<typeof setup>["actor"]) => {
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
  };
  const readLock = (
    actor: ReturnType<typeof setup>["actor"],
    available: boolean,
    enabled: boolean,
  ) => send(actor, "LOCK_STATUS_READ", { status: { available, enabled } });

  test("a phone with a screen lock and App lock off is offered App lock after the name", async () => {
    const { actor, outputs } = setup();
    readLock(actor, true, false);
    await saveName(actor);
    expect(actor.state.name).toBe("offeringAppLock");
    expect(outputs.map((o) => o.type)).toEqual(["NAME_SEEN"]);
  });

  test("without a status the offer is skipped", async () => {
    const { actor } = setup();
    await saveName(actor);
    expect(actor.state.name).toBe("choosingCreateOrJoin");
  });

  test("no screen lock, or App lock already on, skips the offer", async () => {
    for (const [available, enabled] of [
      [false, false],
      [true, true],
    ] as const) {
      const { actor } = setup();
      readLock(actor, available, enabled);
      await saveName(actor);
      expect(actor.state.name).toBe("choosingCreateOrJoin");
    }
  });

  test("a status read while the name is saving still counts", async () => {
    const { actor } = setup();
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    expect(actor.state.name).toBe("savingName");
    readLock(actor, true, false);
    await actor.settled();
    expect(actor.state.name).toBe("offeringAppLock");
  });

  test("a name saved before the status read ends waits for it, then offers App lock once", async () => {
    const { actor } = setup();
    send(actor, "LOCK_READ_STARTED");
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
    expect(actor.state.name).toBe("waitingForLockStatus");
    expect(onboardingViewModel(actor.snapshot(), "").saving).toBe(true);
    readLock(actor, true, false);
    await actor.settled();
    expect(actor.state.name).toBe("offeringAppLock");
  });

  test("a name saved while the read is pending moves on when the read gives up", async () => {
    const { actor } = setup();
    send(actor, "LOCK_READ_STARTED");
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    await actor.settled();
    send(actor, "LOCK_READ_GAVE_UP");
    await actor.settled();
    expect(actor.state.name).toBe("choosingCreateOrJoin");
  });

  test("a status read before the name is saved does not hold the person", async () => {
    const { actor } = setup();
    send(actor, "LOCK_READ_STARTED");
    readLock(actor, true, false);
    await saveName(actor);
    expect(actor.state.name).toBe("offeringAppLock");
  });

  test("a read that gave up before the name is saved does not hold the person", async () => {
    const { actor } = setup();
    send(actor, "LOCK_READ_STARTED");
    send(actor, "LOCK_READ_GAVE_UP");
    await saveName(actor);
    expect(actor.state.name).toBe("choosingCreateOrJoin");
  });

  test("Enable asks the phone and, once confirmed, moves on with App lock on", async () => {
    const { actor, setEnabled } = setup();
    readLock(actor, true, false);
    await saveName(actor);
    send(actor, "TURN_ON_APP_LOCK");
    expect(actor.state.name).toBe("turningOnAppLock");
    await actor.settled();
    expect(setEnabled).toHaveBeenCalledTimes(1);
    expect(setEnabled).toHaveBeenCalledWith(true);
    expect(actor.state.name).toBe("choosingCreateOrJoin");
    expect(actor.snapshot().context.lock).toEqual({ available: true, enabled: true });
  });

  test("a cancelled prompt leaves the person on the card", async () => {
    const { actor } = setup(vi.fn().mockResolvedValue([null, { enabled: false }]));
    readLock(actor, true, false);
    await saveName(actor);
    send(actor, "TURN_ON_APP_LOCK");
    await actor.settled();
    expect(actor.state.name).toBe("offeringAppLock");
    expect(actor.snapshot().context.error).toBeNull();
  });

  test("a failed attempt returns to the offer with an error, and Enable clears it", async () => {
    const setEnabled = vi
      .fn()
      .mockResolvedValueOnce([new Error("x"), null])
      .mockReturnValue(new Promise(() => {}));
    const { actor } = setup(setEnabled);
    readLock(actor, true, false);
    await saveName(actor);
    send(actor, "TURN_ON_APP_LOCK");
    await actor.settled();
    expect(actor.state.name).toBe("offeringAppLock");
    expect(actor.snapshot().context.lock).toEqual({ available: true, enabled: false });
    expect(onboardingViewModel(actor.snapshot(), "").error).toBe(
      "Couldn't turn on App lock. You can turn it on later in Settings.",
    );
    send(actor, "TURN_ON_APP_LOCK");
    expect(actor.state.name).toBe("turningOnAppLock");
    expect(onboardingViewModel(actor.snapshot(), "").error).toBeNull();
  });

  test("a thrown failure also shows the error", async () => {
    const { actor } = setup(vi.fn().mockRejectedValue(new Error("boom")));
    readLock(actor, true, false);
    await saveName(actor);
    send(actor, "TURN_ON_APP_LOCK");
    await actor.settled();
    expect(actor.state.name).toBe("offeringAppLock");
    expect(onboardingViewModel(actor.snapshot(), "").error).toBe(
      "Couldn't turn on App lock. You can turn it on later in Settings.",
    );
  });

  test("cancelling the prompt shows no error", async () => {
    const { actor } = setup(vi.fn().mockResolvedValue([null, { enabled: false }]));
    readLock(actor, true, false);
    await saveName(actor);
    send(actor, "TURN_ON_APP_LOCK");
    await actor.settled();
    expect(actor.state.name).toBe("offeringAppLock");
    expect(onboardingViewModel(actor.snapshot(), "").error).toBeNull();
  });

  test("Not now moves on without asking the phone", async () => {
    const { actor, setEnabled } = setup();
    readLock(actor, true, false);
    await saveName(actor);
    send(actor, "SKIP_APP_LOCK");
    expect(actor.state.name).toBe("choosingCreateOrJoin");
    expect(setEnabled).not.toHaveBeenCalled();
  });

  test("turningOnLock is true only while the prompt is open", async () => {
    const { actor } = setup(vi.fn().mockReturnValue(new Promise(() => {})));
    readLock(actor, true, false);
    await saveName(actor);
    expect(onboardingViewModel(actor.snapshot(), "").turningOnLock).toBe(false);
    send(actor, "TURN_ON_APP_LOCK");
    expect(onboardingViewModel(actor.snapshot(), "").turningOnLock).toBe(true);
  });
});

describe("onboardingViewModel", () => {
  const build = () => onboardingMachine.create({});
  const send = (a: ReturnType<typeof build>, type: string, payload?: unknown) =>
    (a as any).send({ type, payload });

  test("initial snapshot takes the user name from the caller", () => {
    expect(onboardingViewModel(build().snapshot(), "Quiet Otter")).toEqual({
      card: 0,
      cardCount: INTRO_CARD_COUNT,
      state: "showingIntroCards",
      saving: false,
      turningOnLock: false,
      error: null,
      fatal: false,
      userName: "Quiet Otter",
      draftName: "",
    });
  });

  test("saving while the name is stored", () => {
    mock.setName.mockReturnValue(new Promise(() => {}));
    const actor = onboardingMachine.create({ gateway: mock } as any);
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    const vm = onboardingViewModel(actor.snapshot(), "");
    expect(vm.state).toBe("savingName");
    expect(vm.saving).toBe(true);
  });
});

describe("showsAppNav", () => {
  test.each([
    "showingIntroCards",
    "askingForName",
    "savingName",
    "waitingForLockStatus",
    "offeringAppLock",
    "turningOnAppLock",
  ] as const)("hides the tabs on the welcome during %s", (s) =>
    expect(showsAppNav("welcome", s)).toBe(false),
  );
  test("shows the tabs on Start sharing", () =>
    expect(showsAppNav("welcome", "choosingCreateOrJoin")).toBe(true));
  test.each(["gallery", "sharing", "settings", undefined])("shows the tabs on %s", (route) =>
    expect(showsAppNav(route, "showingIntroCards")).toBe(true),
  );
});

describe("the phone's own words", () => {
  test("are kept in any step and move nobody", () => {
    const actor = onboardingMachine.create({});
    actor.send({ type: "OWN_WORDS_READ", payload: { words: "a b c d e f" } } as never);
    expect(onboardingViewModel(actor.snapshot(), "")).toMatchObject({
      state: "showingIntroCards",
      card: 0,
      ownWords: "a b c d e f",
    });
  });
});

describe("onboarding for an invited person", () => {
  const build = () => onboardingMachine.create({});
  const send = (a: ReturnType<typeof build>, type: string, payload?: unknown) =>
    (a as any).send({ type, payload });
  const view = (a: ReturnType<typeof build>) => onboardingViewModel(a.snapshot(), "");
  const invite = { code: "a".repeat(64), owner: "b".repeat(64) };

  test("an invite that arrives while the name is saved is kept for the last step", () => {
    const actor = build();
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "SAVE_PROFILE");
    expect(view(actor).state).toBe("savingName");
    send(actor, "INVITE_HELD", { invite });
    expect(view(actor)).toMatchObject({ state: "savingName", invite });
  });

  test("an invite before the first Next leaves one card, and Next goes to the name step", () => {
    const actor = build();
    send(actor, "INVITE_HELD", { invite });
    expect(view(actor)).toMatchObject({ state: "showingIntroCards", card: 0, cardCount: 1 });
    send(actor, "NEXT");
    expect(view(actor).state).toBe("askingForName");
  });

  test("Back from the name step returns to card 0 when the invite dropped the other cards", () => {
    const actor = build();
    send(actor, "INVITE_HELD", { invite });
    send(actor, "NEXT");
    send(actor, "BACK");
    expect(view(actor)).toMatchObject({ state: "showingIntroCards", card: 0 });
  });

  test("an invite on the second card leaves every card and is kept", () => {
    const actor = build();
    send(actor, "NEXT");
    send(actor, "INVITE_HELD", { invite });
    expect(view(actor)).toMatchObject({
      state: "showingIntroCards",
      card: 1,
      cardCount: 3,
      invite,
    });
  });

  test("an invite on the name step after Skip, then Back and Next, keeps the draft name", () => {
    const actor = build();
    send(actor, "SKIP");
    send(actor, "EDIT_NAME", { name: "Maya" });
    send(actor, "INVITE_HELD", { invite });
    expect(view(actor)).toMatchObject({ state: "askingForName", draftName: "Maya" });
    send(actor, "BACK");
    expect(view(actor)).toMatchObject({ state: "showingIntroCards", card: 0, cardCount: 1 });
    send(actor, "NEXT");
    expect(view(actor)).toMatchObject({ state: "askingForName", draftName: "Maya" });
  });
});
