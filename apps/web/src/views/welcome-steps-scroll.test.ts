import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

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
import { gateway } from "../gateway";
import "./welcome";

const scrollTo = vi.fn<(x: number, y: number) => void>();

beforeEach(() => {
  scrollTo.mockClear();
  vi.stubGlobal("window", { scrollTo });
  route.current = "welcome";
});

// One singleton machine per file: each test starts from the step the one before it left.
describe("welcome scroll, intro card and the name", () => {
  it("goes to the top when the next intro card shows, and back to the first", () => {
    expect(onboarding.state()).toBe("showingIntroCards");
    onboarding.next();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
    onboarding.back();
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("goes to the top when a phone without App lock to offer moves from the name to create or join", async () => {
    vi.mocked(gateway.setName).mockResolvedValue([null, { name: "Ada" }]);
    onboarding.skip();
    onboarding.lockStatusRead({ available: false, enabled: false });
    scrollTo.mockClear();
    onboarding.editName("Ada");
    onboarding.saveProfile();
    await vi.waitFor(() => expect(onboarding.state()).toBe("choosingCreateOrJoin"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  });
});
