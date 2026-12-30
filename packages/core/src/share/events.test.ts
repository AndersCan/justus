import { describe, expect, it } from "vite-plus/test";
import { justusShareEvents } from "./events";

describe("justusShareEvents.share.send", () => {
  it("targets justus.share with the text as the only arg", () => {
    const envelope = justusShareEvents.share.send("Join me");
    expect(envelope).toMatchObject({ pluginId: "justus.share", event: "share.send" });
    expect(envelope.args).toEqual({ text: "Join me" });
  });
});

describe("justusShareEvents.share.sendFiles", () => {
  it("targets justus.share with the batch and names", () => {
    const envelope = justusShareEvents.share.sendFiles({ batch: "one", names: ["a.jpg"] });
    expect(envelope).toMatchObject({ pluginId: "justus.share", event: "share.send_files" });
    expect(envelope.args).toEqual({ batch: "one", names: ["a.jpg"] });
  });
});

describe("justusShareEvents.share.saveFiles", () => {
  it("targets justus.share with the batch and names, and waits for many files", () => {
    const envelope = justusShareEvents.share.saveFiles({ batch: "one", names: ["a.heic"] });
    expect(envelope).toMatchObject({ pluginId: "justus.share", event: "share.save_files" });
    expect(envelope.args).toEqual({ batch: "one", names: ["a.heic"] });
  });
});

describe("justusShareEvents.share.sendLogs", () => {
  it("names the saved file and nothing else", () => {
    const envelope = justusShareEvents.share.sendLogs("justus-logs-1.txt");
    expect(envelope).toMatchObject({ pluginId: "justus.share", event: "share.send_logs" });
    expect(envelope.args).toEqual({ name: "justus-logs-1.txt" });
  });
});

describe("justusShareEvents.share.blockScreenshots", () => {
  it("targets justus.share with whether they are blocked", () => {
    const envelope = justusShareEvents.share.blockScreenshots({ isBlocked: true });
    expect(envelope).toMatchObject({ pluginId: "justus.share", event: "share.block_screenshots" });
    expect(envelope.args).toEqual({ isBlocked: true });
  });
});

describe("justusShareEvents.share.statusBar", () => {
  it("targets justus.share with what is behind the bar and the chosen theme", () => {
    const args = { isDark: true, theme: "light" } as const;
    const envelope = justusShareEvents.share.statusBar(args);
    expect(envelope).toMatchObject({ pluginId: "justus.share", event: "share.status_bar" });
    expect(envelope.args).toEqual(args);
  });
});
