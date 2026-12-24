// @vitest-environment happy-dom
import { render } from "lit-html";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

const { save, sendLogs, toast } = vi.hoisted(() => ({
  save: vi.fn(),
  sendLogs: vi.fn(),
  toast: vi.fn(),
}));
const line = { seq: 1, ts: 1000, level: "warn", source: "web", message: "slow" };
const view = async () => [null, { entries: [line] }];
vi.mock("../gateway", () => ({ gateway: { logs: { save, view }, share: { sendLogs } } }));
vi.mock("./toast", () => ({ toast }));
const { logsController, logsPanel } = await import("./logs");

function button(): HTMLButtonElement {
  const all = [...document.querySelectorAll("button")];
  const found = all.find((it) => it.textContent?.trim() === "Download");
  if (!found) throw new Error("no Download button");
  return found;
}

beforeEach(async () => {
  save.mockResolvedValue([null, { name: "justus-logs-1.txt" }]);
  sendLogs.mockResolvedValue([null, { shown: true }]);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("a line")));
  render(logsPanel(), document.body);
  await vi.waitFor(() => expect(button().disabled).toBe(false));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

test("in the store apps the file goes to the share sheet, with the filters on screen", async () => {
  vi.stubGlobal("BareShell", true);
  logsController.setLevel("warn");
  logsController.toggleSource("web");
  await logsController.download();
  logsController.setLevel("all");
  logsController.toggleSource("web");
  expect(save).toHaveBeenCalledWith({ level: "warn", sources: ["web"] });
  expect(sendLogs).toHaveBeenCalledWith("justus-logs-1.txt");
  expect(fetch).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});

test("two taps make one file and open one share sheet, and the button waits", async () => {
  vi.stubGlobal("BareShell", true);
  let finish = (_answer: unknown) => {};
  save.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  const tapped = button();
  tapped.click();
  tapped.click();
  void logsController.download();
  await vi.waitFor(() => expect(button().disabled).toBe(true));
  finish([null, { name: "justus-logs-1.txt" }]);
  await vi.waitFor(() => expect(button().disabled).toBe(false));
  expect(save).toHaveBeenCalledTimes(1);
  expect(sendLogs).toHaveBeenCalledTimes(1);
  expect(toast).not.toHaveBeenCalled();
});

test("a file that cannot be saved or shared is said, and a new try may start", async () => {
  vi.stubGlobal("BareShell", true);
  save.mockResolvedValueOnce([new Error("disk full"), null]);
  await logsController.download();
  expect(sendLogs).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledTimes(1);
  sendLogs.mockRejectedValueOnce(new Error("no answer"));
  await logsController.download();
  expect(toast).toHaveBeenCalledTimes(2);
  await logsController.download();
  expect(toast).toHaveBeenCalledTimes(2);
});

test("elsewhere the browser downloads it", async () => {
  await logsController.download();
  expect(fetch).toHaveBeenCalledWith("/__logs?files=all");
  expect(save).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
});
