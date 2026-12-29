import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createNewsTeller } from "./news-teller";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("tells a phone whose proof came late, while it stays connected", async () => {
  const proofs = [undefined, "ben"];
  const sent: string[] = [];
  const teller = createNewsTeller<string>({
    ownIdentity: () => "ada",
    connections: () => [{ conn: 1, identity: "ben" }],
    provenIdentity: () => Promise.resolve(proofs.shift()),
    send(_conn, message) {
      sent.push(message);
      return true;
    },
    newsFor: () => [{ about: "album", version: "1", message: "news" }],
    log: () => undefined,
  });
  teller.mayTellMore();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sent).toEqual(["news"]);
  teller.close();
});
