import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const route = vi.hoisted(() => ({ current: "welcome" as string | undefined }));

vi.mock("./arrival-focus", () => ({
  focusOnArrival: vi.fn<() => void>(),
  arrivalFocus: () => undefined,
}));
vi.mock("./toast", () => ({ toast: vi.fn<() => void>() }));
vi.mock("../gateway", () => ({
  gateway: {
    lock: { status: vi.fn<() => void>(), setEnabled: vi.fn<() => void>() },
    setName: vi.fn<() => void>(),
    folders: vi.fn<() => void>(),
    createFolder: vi.fn<() => void>(),
  },
}));
vi.mock("../machines/router-machine", async (importOriginal) => ({
  ...(await importOriginal<typeof RouterModule>()),
  currentPage: () => (route.current ? { route: route.current } : undefined),
}));

import type * as RouterModule from "../machines/router-machine";
import { onboarding } from "../machines/onboarding-machine";
import "./welcome";

const scrollTo = vi.fn<(x: number, y: number) => void>();

beforeEach(() => {
  scrollTo.mockClear();
  vi.stubGlobal("window", { scrollTo });
  route.current = "welcome";
});

afterEach(() => vi.unstubAllGlobals());

describe("welcome scroll", () => {
  it("goes to the top of the page when the step changes", () => {
    expect(onboarding.state()).toBe("showingIntroCards");
    onboarding.skip();
    expect(onboarding.state()).toBe("askingForName");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it("does not scroll when only the name being typed changes", () => {
    onboarding.editName("Ada");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does not scroll when the welcome page is not the one shown", () => {
    route.current = "albums";
    onboarding.editName("Ada");
    onboarding.back();
    expect(onboarding.state()).toBe("showingIntroCards");
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("does not scroll while the name is saved, which is the same step", () => {
    onboarding.skip();
    scrollTo.mockClear();
    onboarding.editName("Ada");
    onboarding.saveProfile();
    expect(onboarding.state()).toBe("savingName");
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
