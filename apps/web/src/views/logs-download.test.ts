// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

const { save, sendLogs, toast } = vi.hoisted(() => ({
  save: vi.fn(),
  sendLogs: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("../gateway", () => ({ gateway: { logs: { save }, share: { sendLogs } } }));
vi.mock("./toast", () => ({ toast }));
const { downloadLogs } = await import("./logs");

beforeEach(() => {
  save.mockResolvedValue([null, { name: "justus-logs-1.txt" }]);
  sendLogs.mockResolvedValue([null, { shown: true }]);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("a line")));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("in the store apps the file goes to the share sheet, with the filters on screen", async () => {
  vi.stubGlobal("BareShell", true);
  await downloadLogs("warn", ["web"]);
  expect(save).toHaveBeenCalledWith({ level: "warn", sources: ["web"] });
  expect(sendLogs).toHaveBeenCalledWith("justus-logs-1.txt");
  expect(fetch).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

test("a file that cannot be saved or shared is said", async () => {
  vi.stubGlobal("BareShell", true);
  save.mockResolvedValueOnce([new Error("disk full"), null]);
  await downloadLogs("all", []);
  expect(sendLogs).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledTimes(1);
  sendLogs.mockResolvedValueOnce([new Error("no sheet"), null]);
  await downloadLogs("all", []);
  expect(toast).toHaveBeenCalledTimes(2);
});

test("elsewhere the browser downloads it", async () => {
  await downloadLogs("all", []);
  expect(fetch).toHaveBeenCalledWith("/__logs?files=all");
  expect(save).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});
