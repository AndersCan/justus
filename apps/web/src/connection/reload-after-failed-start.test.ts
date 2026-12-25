import { ErrorCode, MessageType, type WireMessage } from "@ekrooh/bare/core";
import { describe, expect, it } from "vite-plus/test";
import { RELOAD_PAUSE_MS, reloadAfterFailedStart } from "./reload-after-failed-start";

/** The answer to a request, with an error when `code` is given. */
function answer(code?: ErrorCode): WireMessage {
  const error = code === undefined ? undefined : { code, message: "no" };
  return {
    type: MessageType.ENVELOPE,
    header: {
      type: "INVOKE_RESPONSE",
      pluginId: "justus.photos",
      event: "photos.list",
      requestId: "1",
      error,
    },
    payload: new Uint8Array(0),
  };
}

/** One tab: what it stores and its time go on over a reload, and `reloads` counts them. */
function openTab() {
  const stored = new Map<string, string>();
  const tab = { time: 1_000_000, reloads: 0 };
  /** Starts the page and returns its listener for messages. */
  function startPage(): (message: WireMessage) => void {
    return reloadAfterFailedStart({
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, reloadedAt) => {
          stored.set(key, reloadedAt);
        },
      },
      now: () => tab.time,
      reload: () => {
        tab.reloads++;
      },
    });
  }
  return { tab, startPage };
}

describe("reloadAfterFailedStart", () => {
  it("loads the page again, once, when an answer comes after a failed start", () => {
    const { tab, startPage } = openTab();
    const listen = startPage();
    listen(answer(ErrorCode.TRANSPORT_ERROR));
    listen(answer(ErrorCode.TRANSPORT_ERROR));
    expect(tab.reloads).toBe(0);
    listen(answer());
    listen(answer());
    expect(tab.reloads).toBe(1);
  });

  it("leaves a page that started well alone, also when the connection drops later", () => {
    const { tab, startPage } = openTab();
    const listen = startPage();
    listen(answer());
    listen(answer(ErrorCode.TRANSPORT_ERROR));
    listen(answer());
    expect(tab.reloads).toBe(0);
  });

  it("takes an error the backend itself sent as an answer", () => {
    const { tab, startPage } = openTab();
    const listen = startPage();
    listen(answer(ErrorCode.PLUGIN_ERROR));
    listen(answer(ErrorCode.TRANSPORT_ERROR));
    listen(answer());
    expect(tab.reloads).toBe(0);
  });

  it("does not reload in a loop", () => {
    const { tab, startPage } = openTab();
    function failThenAnswer() {
      const listen = startPage();
      listen(answer(ErrorCode.TRANSPORT_ERROR));
      listen(answer());
    }
    failThenAnswer();
    tab.time += RELOAD_PAUSE_MS - 1;
    failThenAnswer();
    expect(tab.reloads).toBe(1);
    tab.time += 1;
    failThenAnswer();
    expect(tab.reloads).toBe(2);
  });

  it("loads a page it held back again when an answer comes after the pause", () => {
    const { tab, startPage } = openTab();
    const first = startPage();
    first(answer(ErrorCode.TRANSPORT_ERROR));
    first(answer());
    const second = startPage();
    second(answer(ErrorCode.TRANSPORT_ERROR));
    second(answer());
    const heldBack = tab.reloads;
    tab.time += RELOAD_PAUSE_MS;
    second(answer());
    second(answer());
    expect({ heldBack, afterPause: tab.reloads }).toEqual({ heldBack: 1, afterPause: 2 });
  });
});
