import { describe, it, expect, vi } from "vite-plus/test";
import type { WireMessage } from "@ekrooh/bare/core";

const listeners = new Set<(message: WireMessage) => void>();
const sent: { requestId?: string; event?: string }[] = [];

vi.mock("./transport", () => ({
  getTransport: () => ({
    send: (_type: unknown, header: { requestId?: string; event?: string }) => sent.push(header),
    subscribe: (listener: (message: WireMessage) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  }),
}));

describe("gateway", () => {
  it("listens for replies as soon as it loads, before main.ts runs", async () => {
    const { gateway } = await import("./gateway");
    expect(listeners.size).toBe(1);
    const reply = gateway.friends.list();
    const { requestId, event } = sent[0];
    const message = {
      header: {
        type: "INVOKE_RESPONSE",
        pluginId: "justus.friends",
        event,
        requestId,
        result: { friends: [] },
      },
    } as unknown as WireMessage;
    for (const listener of listeners) listener(message);
    const [error, result] = await reply;
    expect(error).toBeNull();
    expect(result).toEqual({ friends: [] });
  });

  it("asks to add photos with the backend's call for this album", async () => {
    const { gateway } = await import("./gateway");
    void gateway.askToAddPhotos("f1");
    expect(sent.at(-1)).toMatchObject({ event: "photos.askToAddPhotos", args: { folderId: "f1" } });
  });

  it("puts a Viewer's ask away with the backend's call for this album, Viewer and ask", async () => {
    const { gateway } = await import("./gateway");
    void gateway.putAskAway("f1", { memberKey: "k1", askedAt: 7 });
    expect(sent.at(-1)).toMatchObject({
      event: "photos.putAskAway",
      args: { folderId: "f1", memberKey: "k1", askedAt: 7 },
    });
  });

  it("declines an invite with the backend's call for this code and owner", async () => {
    const { gateway } = await import("./gateway");
    void gateway.declineOffer("c1", "o1");
    expect(sent.at(-1)).toMatchObject({
      event: "photos.declineOffer",
      args: { code: "c1", owner: "o1" },
    });
  });

  it("clears a declined friend with the backend's call for this album and friend", async () => {
    const { gateway } = await import("./gateway");
    void gateway.clearDeclinedFriend("f1", "k1");
    expect(sent.at(-1)).toMatchObject({
      event: "photos.clearDeclinedFriend",
      args: { folderId: "f1", identity: "k1" },
    });
  });
});
