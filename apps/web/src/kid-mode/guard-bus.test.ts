import type { PluginBus } from "@ekrooh/bare/core";
import { photoEvents } from "@justus/core";
import { expect, test } from "vite-plus/test";
import { guardBus, KID_MODE_REFUSED } from "./guard-bus";

/** A bus that notes what got through. */
function openBus() {
  const sent: string[] = [];
  const bus = {
    dispatch(envelope: { event: string }) {
      sent.push(envelope.event);
      return "id";
    },
    async invoke(envelope: { event: string }) {
      sent.push(envelope.event);
      return [null, {}];
    },
  } as unknown as PluginBus;
  return { bus, sent };
}

test("while Kid mode is on a delete stays in the page and a look goes out; when it is off both go", async () => {
  const { bus, sent } = openBus();
  let isOn = true;
  const guarded = guardBus(bus, { isKidMode: () => isOn });
  const [refusal] = await guarded.invoke(photoEvents.photos.remove("p1", "a1"));
  expect(refusal?.code).toBe(KID_MODE_REFUSED);
  await guarded.invoke(photoEvents.photos.status());
  expect(sent).toEqual(["photos.status"]);
  isOn = false;
  await guarded.invoke(photoEvents.photos.remove("p1", "a1"));
  expect(sent).toEqual(["photos.status", "photos.remove"]);
});

test("a message without an answer is guarded too", () => {
  const { bus, sent } = openBus();
  const guarded = guardBus(bus, { isKidMode: () => true });
  guarded.dispatch({ ...photoEvents.photos.remove("p1"), type: "DISPATCH" } as never);
  expect(sent).toEqual([]);
});
