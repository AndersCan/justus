import {
  areaOf,
  chooseIds,
  commitOutcome,
  isSaved,
  isToggleKey,
  keyAction,
  pointerAction,
  saveMessage,
  toggleAction,
} from "./edit-decisions";
import { describe, expect, it } from "vite-plus/test";

const altE = { code: "KeyE", altKey: true, repeat: false };

describe("isToggleKey", () => {
  it("accepts Alt+E pressed once", () => {
    expect(isToggleKey(altE)).toBe(true);
  });

  it("refuses the E key without Alt", () => {
    expect(isToggleKey({ ...altE, altKey: false })).toBe(false);
  });

  it("refuses another key with Alt", () => {
    expect(isToggleKey({ ...altE, code: "KeyQ" })).toBe(false);
  });

  it("refuses a held key, so auto-repeat does not toggle twice", () => {
    expect(isToggleKey({ ...altE, repeat: true })).toBe(false);
  });
});

describe("chooseIds", () => {
  it("refuses text no catalogue id owns", () => {
    expect(chooseIds([])).toBe("refuse");
  });

  it("opens text owned by one id or shared by several", () => {
    expect([chooseIds(["a.one"]), chooseIds(["a.one", "b.two"])]).toEqual(["open", "open"]);
  });
});

describe("commitOutcome", () => {
  it("keeps the edit open when nothing but spaces is typed", () => {
    expect(commitOutcome({ original: "Skip", typed: "  " })).toBe("empty");
  });

  it("closes without saving when the trimmed words are the same", () => {
    expect(commitOutcome({ original: "Skip", typed: " Skip\n" })).toBe("unchanged");
  });

  it("sends new words", () => {
    expect(commitOutcome({ original: "Skip", typed: "Later" })).toBe("send");
  });
});

describe("isSaved", () => {
  it("is true only for an ok answer", () => {
    expect([isSaved({ ok: true }), isSaved({ ok: false }), isSaved(undefined)]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("saveMessage", () => {
  it("names the saved words", () => {
    expect(saveMessage({ saved: true, count: 1, text: "Later" })).toBe('Saved: "Later"');
  });

  it("counts the places when the words sit under several ids", () => {
    expect(saveMessage({ saved: true, count: 3, text: "Later" })).toBe(
      'Saved in 3 places: "Later"',
    );
  });

  it("says the text is kept when the save failed", () => {
    expect(saveMessage({ saved: false, count: 1, text: "Later" })).toBe(
      "Couldn't save this edit. Your text is still here. Press Enter to try again.",
    );
  });
});

describe("keyAction", () => {
  const idle = { saving: false };

  it("lets other keys type", () => {
    expect(keyAction({ key: "a", shiftKey: false }, idle)).toBe("type");
  });

  it("saves on Enter and cancels on Escape", () => {
    expect(keyAction({ key: "Enter", shiftKey: false }, idle)).toBe("save");
    expect(keyAction({ key: "Escape", shiftKey: false }, idle)).toBe("cancel");
  });

  it("ignores Shift+Enter, so no newline goes in", () => {
    expect(keyAction({ key: "Enter", shiftKey: true }, idle)).toBe("ignore");
  });

  it("ignores every key while a save is in flight", () => {
    const keys = ["a", "Enter", "Escape"].map((key) =>
      keyAction({ key, shiftKey: false }, { saving: true }),
    );
    expect(keys).toEqual(["ignore", "ignore", "ignore"]);
  });
});

describe("pointerAction", () => {
  const idle = {
    active: true,
    area: "elsewhere",
    click: true,
    editing: false,
    saving: false,
  } as const;

  it("passes everything while edit mode is off", () => {
    expect(pointerAction({ ...idle, active: false })).toBe("pass");
  });

  it("passes the banner", () => {
    expect(pointerAction({ ...idle, area: "banner" })).toBe("pass");
  });

  it("only moves the caret inside the open edit", () => {
    expect(pointerAction({ ...idle, area: "edit", editing: true })).toBe("caret");
  });

  it("swallows presses that are not clicks", () => {
    expect(pointerAction({ ...idle, click: false })).toBe("swallow");
  });

  it("starts an edit on a click with none open", () => {
    expect(pointerAction(idle)).toBe("start");
  });

  it("cancels the open edit on a click elsewhere", () => {
    expect(pointerAction({ ...idle, editing: true })).toBe("cancel");
  });

  it("swallows a press on the element holding the open edit, without cancelling it", () => {
    expect(pointerAction({ ...idle, area: "holder", editing: true })).toBe("swallow");
  });

  it("swallows a click elsewhere while a save is in flight", () => {
    expect(pointerAction({ ...idle, editing: true, saving: true })).toBe("swallow");
  });
});

describe("toggleAction", () => {
  it("ignores keys other than Alt+E", () => {
    expect(toggleAction({ ...altE, altKey: false }, { active: false, saving: false })).toBe(
      "ignore",
    );
  });

  it("shows edit mode when off and hides it when on", () => {
    expect(toggleAction(altE, { active: false, saving: false })).toBe("show");
    expect(toggleAction(altE, { active: true, saving: false })).toBe("hide");
  });

  it("ignores Alt+E while a save is in flight", () => {
    expect(toggleAction(altE, { active: true, saving: true })).toBe("ignore");
  });
});

interface FakeNode {
  name: string;
  contains(other: FakeNode): boolean;
}

describe("areaOf", () => {
  /** A node that holds the nodes named in `inside`. */
  function node(inside: string[] = []): FakeNode {
    return { name: "", contains: (other) => inside.includes(other.name) };
  }
  const banner = { ...node(), name: "banner" };
  const edit = { ...node(), name: "edit" };

  it("is elsewhere for a target that is not a page node", () => {
    expect(areaOf({ target: undefined, banner, edit, holder: undefined })).toBe("elsewhere");
  });

  it("finds the banner", () => {
    expect(
      areaOf({ target: { ...node(), name: "x" }, banner: node(["x"]), edit, holder: undefined }),
    ).toBe("banner");
  });

  it("tells inside the open edit from the button holding it", () => {
    const words = { ...node(), name: "words" };
    const button = { ...node(["button", "edit"]), name: "button" };
    expect([
      areaOf({ target: words, banner, edit: node(["words"]), holder: undefined }),
      areaOf({ target: button, banner, edit, holder: button }),
    ]).toEqual(["edit", "holder"]);
  });

  it("is elsewhere for a node around the button holding the edit", () => {
    const row = { ...node(["button", "edit"]), name: "row" };
    const button = { ...node(["button", "edit"]), name: "button" };
    expect([
      areaOf({ target: row, banner, edit, holder: button }),
      areaOf({ target: row, banner, edit, holder: undefined }),
    ]).toEqual(["elsewhere", "elsewhere"]);
  });

  it("is elsewhere for other nodes, and with no edit open", () => {
    const other = { ...node(), name: "other" };
    expect([
      areaOf({ target: other, banner, edit, holder: undefined }),
      areaOf({ target: other, banner, edit: undefined, holder: undefined }),
    ]).toEqual(["elsewhere", "elsewhere"]);
  });
});
