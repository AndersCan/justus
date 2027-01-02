/** Which phones can show the code of a computer, on fake devices. */
import { describe, expect, it } from "vite-plus/test";
import { start } from "../fakes/fake-devices.ts";
import { fakeStoreDeps } from "../fakes/fake-store-deps.ts";

describe("whether a phone can show the code of a computer", () => {
  it.each([
    { title: "with nothing on it", friends: [], canShowCode: true },
    {
      title: "not with a friend, whom starting over would delete",
      friends: [{ identity: "b".repeat(64), name: "Ben" }],
      canShowCode: undefined,
    },
  ])("$title", async ({ friends, canShowCode }) => {
    const phone = await start(fakeStoreDeps({ deviceName: "Old phone", friends: () => friends }));
    const own = await phone.store.computers();
    expect(own.read().canShowCode).toBe(canShowCode);
  });
});
