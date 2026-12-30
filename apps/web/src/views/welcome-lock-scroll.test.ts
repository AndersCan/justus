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

describe("welcome scroll, App lock offer", () => {
  it("goes to the top when the App lock offer shows after the name", async () => {
    vi.mocked(gateway.setName).mockResolvedValue([null, { name: "Ada" }]);
    onboarding.skip();
    onboarding.lockStatusRead({ available: true, enabled: false });
    scrollTo.mockClear();
    onboarding.editName("Ada");
    onboarding.saveProfile();
    await vi.waitFor(() => expect(onboarding.state()).toBe("offeringAppLock"));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  });

  it("goes to the top when Not now moves on to create or join", () => {
    scrollTo.mockClear();
    onboarding.skipAppLock();
    expect(onboarding.state()).toBe("choosingCreateOrJoin");
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
  });
});
