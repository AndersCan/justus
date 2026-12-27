import { CONVERT_TIMEOUT_MS } from "@justus/core";
import { expect, it } from "vite-plus/test";
import { createHostConvert } from "./convert-port.ts";

const JOB = { path: "/cache/1.photo", out: "/cache/1.jpg", hdr: true };

it("calls the phone's converter with its time limit", async () => {
  const calls: unknown[] = [];
  const convert = createHostConvert((call, args) => {
    calls.push({ call, args });
    return Promise.resolve({ result: { result: "made" } });
  });
  const answer = await convert(JOB);
  const call = {
    pluginId: "justus.convert",
    name: "convert.toJpeg",
    timeoutMs: CONVERT_TIMEOUT_MS,
  };
  expect({ answer, calls }).toEqual({ answer: "made", calls: [{ call, args: JOB }] });
});

it("passes on that the phone wants to do it later", async () => {
  const convert = createHostConvert(() => Promise.resolve({ result: { result: "later" } }));
  expect(await convert(JOB)).toBe("later");
});

it.each([null, undefined, "made", {}, { result: "done" }, { result: 1 }, []])(
  "takes the reply %j as cannot",
  async (reply) => {
    const convert = createHostConvert(() => Promise.resolve({ result: reply }));
    expect(await convert(JOB)).toBe("cannot");
  },
);

it("takes no host at all as cannot", async () => {
  const convert = createHostConvert(() => Promise.resolve(undefined));
  expect(await convert(JOB)).toBe("cannot");
});

it("takes a phone without a converter as cannot", async () => {
  const error = { code: "UNSUPPORTED_CAPABILITY" };
  const convert = createHostConvert(() => Promise.resolve({ error }));
  expect(await convert(JOB)).toBe("cannot");
});

it("takes a call that ran out of time or was cut off as later", async () => {
  const timedOut = createHostConvert(() => Promise.resolve({ error: { code: "TIMEOUT" } }));
  const cutOff = createHostConvert(() => Promise.reject(new Error("the app closes")));
  expect([await timedOut(JOB), await cutOff(JOB)]).toEqual(["later", "later"]);
});
