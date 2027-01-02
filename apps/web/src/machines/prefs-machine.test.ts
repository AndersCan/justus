// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vite-plus/test";
import { shownTheme } from "../utils/theme";
import { prefsMachine, prefs, prefsActor } from "./prefs-machine";

beforeEach(() => {
  localStorage.clear();
});

describe("prefs", () => {
  it("starts from the stored values", () => {
    localStorage.setItem("justus:gallery-density", "compact");
    const a = prefsMachine.create({});
    expect(a.snapshot().context.density).toBe("compact");
    expect(a.snapshot().context.sort).toBe("added");
  });

  it("setDensity writes storage and context", () => {
    prefs.setDensity("compact");
    expect(localStorage.getItem("justus:gallery-density")).toBe("compact");
    expect(prefsActor.snapshot().context.density).toBe("compact");
  });

  it("the calendar is shown but not saved, and the size stays for the way back", () => {
    prefs.setDensity("compact");
    prefs.setZoom("month");
    expect(prefsActor.snapshot().context).toMatchObject({ calendar: "month", density: "compact" });
    expect(prefsMachine.create({}).snapshot().context.calendar).toBeUndefined();
    prefs.leaveCalendar();
    expect(prefsActor.snapshot().context).toMatchObject({
      calendar: undefined,
      density: "compact",
    });
  });

  it("a size from the calendar leaves it, and is saved", () => {
    prefs.setZoom("month");
    prefs.setZoom("dense");
    expect(prefsActor.snapshot().context).toMatchObject({ calendar: undefined, density: "dense" });
    expect(localStorage.getItem("justus:gallery-density")).toBe("dense");
  });

  it("the picked months are shown but not saved", () => {
    prefs.pickMonths({ from: 5, to: 7 });
    expect(prefsActor.snapshot().context.pickedMonths).toEqual({ from: 5, to: 7 });
    expect(localStorage.length).toBe(0);
    prefs.pickMonths(undefined);
    expect(prefsActor.snapshot().context.pickedMonths).toBeUndefined();
  });

  it("setSort and setTheme write storage and context", () => {
    prefs.setSort("taken");
    prefs.setTheme("dark");
    expect(localStorage.getItem("justus:photo-sort")).toBe("taken");
    expect(prefsActor.snapshot().context.sort).toBe("taken");
    expect(prefsActor.snapshot().context.theme).toBe("dark");
  });

  it.each([
    { chosen: undefined, saved: "dark", shown: "dark" },
    { chosen: undefined, saved: "light", shown: "light" },
    { chosen: "light", saved: "dark", shown: "light" },
    { chosen: undefined, saved: "system", shown: "system" },
    { chosen: undefined, saved: undefined, shown: "system" },
  ] as const)(
    "themeCameLate: $saved after $chosen was chosen shows $shown",
    ({ chosen, saved, shown }) => {
      prefs.setTheme(chosen ?? "system");
      prefs.themeCameLate(saved);
      expect(prefsActor.snapshot().context.theme).toBe(shown);
      expect(shownTheme()).toBe(shown);
    },
  );

  it("showSortForNow changes what the screens show and saves nothing", () => {
    prefs.setSort("added");
    localStorage.clear();
    prefs.showSortForNow("taken");
    expect(prefsActor.snapshot().context.sort).toBe("taken");
    expect(localStorage.getItem("justus:photo-sort")).toBeNull();
  });
});
