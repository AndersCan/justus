// @vitest-environment happy-dom
import { expect, test, vi } from "vite-plus/test";
import { requests, requestsActor } from "../machines/requests-machine";
import { gateway } from "../gateway";
import { toast } from "./toast";
import "./album";

vi.mock("./toast", () => ({ toast: vi.fn() }));
vi.mock("../gateway", () => ({
  gateway: {
    friends: { list: vi.fn(() => Promise.resolve([undefined, { friends: [] }])) },
    folders: vi.fn(),
    requests: vi.fn(),
    respond: vi.fn(() => Promise.resolve([undefined, { ok: true }])),
    logs: { view: vi.fn(), clear: vi.fn() },
  },
}));

test("Accept all for 25 people ends in one toast, not one per person", async () => {
  const requesterKeys = Array.from({ length: 25 }, (_, index) => `guest${index}`);
  const waiting = requesterKeys.map((requesterKey) => {
    return { folderId: "f1", requesterKey, requesterName: requesterKey, viaInvite: true };
  });
  vi.mocked(gateway.requests)
    .mockResolvedValueOnce([undefined, { requests: waiting }] as never)
    .mockResolvedValueOnce([undefined, { requests: [] }] as never);
  requests.refresh();
  await requestsActor.settled();
  requests.acceptAll({ folderId: "f1", requesterKeys, role: "member", askedBy: {} });
  requests.confirmAcceptAll();
  await requestsActor.settled();
  expect(gateway.respond).toHaveBeenCalledTimes(25);
  expect(requestsActor.snapshot().context.requests).toEqual([]);
  expect(vi.mocked(toast).mock.calls).toEqual([["25 people are in and can add photos and videos"]]);
});
