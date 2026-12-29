// @vitest-environment happy-dom
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

const mock = vi.hoisted(() => ({
  folders: vi.fn(),
  requests: vi.fn(),
  status: vi.fn(),
}));
vi.mock("../gateway", () => ({
  gateway: {
    folders: mock.folders,
    requests: mock.requests,
    status: mock.status,
    ask: vi.fn(),
    joinOffer: vi.fn(),
    createFolder: vi.fn(),
    logs: { view: vi.fn(), clear: vi.fn() },
  },
}));

async function startOn(path: string) {
  vi.resetModules();
  history.replaceState(null, "", path);
  await import("./albums");
}

describe("the app's start page and the join requests", () => {
  beforeEach(() => {
    mock.folders.mockResolvedValue([null, { folders: [], activeId: null }]);
    mock.requests.mockReset().mockResolvedValue([null, { requests: [] }]);
    mock.status.mockResolvedValue([null, {}]);
  });

  test("the app starting on an album's People page asks for them", async () => {
    await startOn("/sharing/a1");
    expect(mock.requests).toHaveBeenCalled();
  });

  test("the app starting elsewhere does not", async () => {
    await startOn("/");
    expect(mock.requests).not.toHaveBeenCalled();
  });
});
