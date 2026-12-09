import {
  chooseId,
  clickAction,
  isChanged,
  keyAction,
  saveError,
  saveFailure,
  startsOn,
  toggleAction,
} from "./edit-decisions";
import { describe, expect, it } from "vite-plus/test";

describe("chooseId", () => {
  it("refuses text that no catalogue id owns", () => {
    expect(chooseId([])).toEqual({
      refuse: "Not editable here: only plain sentences from the copy catalogue can be edited.",
    });
  });

  it("refuses text shared by several ids and names the count", () => {
    expect(chooseId(["a.one", "b.two"])).toEqual({
      refuse: "This text is shared by 2 copy ids; edit it in the copy review.",
    });
  });

  it("opens the one id that owns the text", () => {
    expect(chooseId(["welcome.skip"])).toEqual({ open: "welcome.skip" });
  });
});

describe("saveFailure", () => {
  it("names the server's error when it sent one", () => {
    expect(saveFailure({ reason: 500, body: { error: "disk full" } })).toBe(
      "Not saved (disk full). Fix the text and press Enter, or Escape.",
    );
  });

  it("falls back to the status when the body has no error", () => {
    expect(saveFailure({ reason: 500, body: "<html>" })).toBe(
      "Not saved (500). Fix the text and press Enter, or Escape.",
    );
  });
});

describe("saveError", () => {
  it("is undefined for a saved edit", () => {
    expect(saveError({ response: { ok: true, status: 200 }, body: {} })).toBeUndefined();
  });

  it("names the server's error for a refused save", () => {
    expect(saveError({ response: { ok: false, status: 400 }, body: { error: "unknown id" } })).toBe(
      "Not saved (unknown id). Fix the text and press Enter, or Escape.",
    );
  });

  it("says network error when no response came", () => {
    expect(saveError({ response: undefined, body: undefined })).toBe(
      "Not saved (network error). Fix the text and press Enter, or Escape.",
    );
  });
});

describe("isChanged", () => {
  it("is false for the same words with spaces around them", () => {
    expect(isChanged({ original: "Skip", typed: " Skip\n" })).toBe(false);
  });

  it("is true for new words", () => {
    expect(isChanged({ original: "Skip", typed: "Later" })).toBe(true);
  });
});

describe("keyAction", () => {
  it("lets other keys type", () => {
    expect(keyAction("a", { saving: false })).toBe("type");
    expect(keyAction("a", { saving: true })).toBe("type");
  });

  it("saves on Enter and cancels on Escape", () => {
    expect(keyAction("Enter", { saving: false })).toBe("save");
    expect(keyAction("Escape", { saving: false })).toBe("cancel");
  });

  it("ignores Enter and Escape while a save is in flight, so a second Enter does not save twice", () => {
    expect(keyAction("Enter", { saving: true })).toBe("ignore");
    expect(keyAction("Escape", { saving: true })).toBe("ignore");
  });
});

describe("clickAction", () => {
  const idle = { active: true, inside: false, editing: false, saving: false };

  it("passes every click through when edit mode is off", () => {
    expect(clickAction({ ...idle, active: false })).toBe("pass");
    expect(clickAction({ ...idle, active: false, editing: true })).toBe("pass");
  });

  it("passes a click inside the banner or the open text, so the caret moves", () => {
    expect(clickAction({ ...idle, inside: true })).toBe("pass");
    expect(clickAction({ ...idle, inside: true, editing: true })).toBe("pass");
  });

  it("starts an edit when none is open", () => {
    expect(clickAction(idle)).toBe("start");
  });

  it("cancels the open edit on a click elsewhere", () => {
    expect(clickAction({ ...idle, editing: true })).toBe("cancel");
  });

  it("holds a click elsewhere while a save is in flight", () => {
    expect(clickAction({ ...idle, editing: true, saving: true })).toBe("hold");
  });
});

describe("toggleAction", () => {
  const altE = { code: "KeyE", altKey: true, repeat: false };

  it("ignores keys other than Alt+E", () => {
    expect(toggleAction({ ...altE, altKey: false }, { active: false, saving: false })).toBe(
      "ignore",
    );
  });

  it("shows edit mode when off and hides it when on", () => {
    expect(toggleAction(altE, { active: false, saving: false })).toBe("show");
    expect(toggleAction(altE, { active: true, saving: false })).toBe("hide");
  });

  it("holds while a save is in flight", () => {
    expect(toggleAction(altE, { active: true, saving: true })).toBe("hold");
  });
});

describe("startsOn", () => {
  it("starts on after an odd number of early presses", () => {
    expect([0, 1, 2, 3].map(startsOn)).toEqual([false, true, false, true]);
  });
});
