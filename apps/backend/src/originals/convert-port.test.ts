import { CONVERT_TIMEOUT_MS } from "@justus/core";
import { expect, it } from "vite-plus/test";
import { createHostConvert } from "./convert-port.ts";

const JOB = { path: "/cache/1.photo", out: "/cache/1.jpg", hdr: true };

it("calls the phone's converter with its time limit", async () => {
  const calls: unknown[] = [];
  const convert = createHostConvert((call, args) => {
    calls.push({ call, args });
    return Promise.resolve({ result: "made" });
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
  const convert = createHostConvert(() => Promise.resolve({ result: "later" }));
  expect(await convert(JOB)).toBe("later");
});

it.each([null, undefined, "made", {}, { result: "done" }, { result: 1 }, []])(
  "takes the reply %j as cannot",
  async (reply) => {
    const convert = createHostConvert(() => Promise.resolve(reply));
    expect(await convert(JOB)).toBe("cannot");
  },
);

it("takes a timeout and a missing phone as cannot", async () => {
  const late = createHostConvert(() => Promise.reject(new Error("timeout")));
  const missing = createHostConvert(() => {
    throw new Error("no host");
  });
  expect([await late(JOB), await missing(JOB)]).toEqual(["cannot", "cannot"]);
});
