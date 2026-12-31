import { expect, it } from "vite-plus/test";
import { identityOfRequester } from "./identity-of-requester.ts";

interface FakeDrive {
  name: string;
}

const HELD: FakeDrive = { name: "held" };
const OPENED: FakeDrive = { name: "opened" };

interface FakeOptions {
  held?: FakeDrive;
  openFails?: boolean;
  readFails?: boolean;
  releaseFails?: boolean;
}

/** Hand-written drive ports that record each call in order. */
function fakePorts(options: FakeOptions = {}) {
  const calls: string[] = [];
  const ports = {
    held: options.held,
    open: () => {
      calls.push("open");
      return options.openFails ? Promise.reject(new Error("no drive")) : Promise.resolve(OPENED);
    },
    identityOfDrive: (drive: FakeDrive) => {
      calls.push(`identity:${drive.name}`);
      return options.readFails
        ? Promise.reject(new Error("unreadable"))
        : Promise.resolve("the-identity");
    },
    release: (drive: FakeDrive) => {
      calls.push(`release:${drive.name}`);
      return options.releaseFails ? Promise.reject(new Error("busy")) : Promise.resolve();
    },
  };
  return { calls, ports };
}

it("a drive already held gives its identity, and is neither opened nor released", async () => {
  const { calls, ports } = fakePorts({ held: HELD });
  expect(await identityOfRequester(ports)).toBe("the-identity");
  expect(calls).toEqual(["identity:held"]);
});

it("no drive held: opens one, returns its identity, and releases it once", async () => {
  const { calls, ports } = fakePorts();
  expect(await identityOfRequester(ports)).toBe("the-identity");
  expect(calls).toEqual(["open", "identity:opened", "release:opened"]);
});

it("a drive that cannot be opened gives no identity, and nothing is read or released", async () => {
  const { calls, ports } = fakePorts({ openFails: true });
  expect(await identityOfRequester(ports)).toBeUndefined();
  expect(calls).toEqual(["open"]);
});

it("a drive whose identity cannot be read is still released, and the read error reaches the caller", async () => {
  const { calls, ports } = fakePorts({ readFails: true });
  await expect(identityOfRequester(ports)).rejects.toThrow("unreadable");
  expect(calls).toEqual(["open", "identity:opened", "release:opened"]);
});

it("a release that fails does not hide the identity", async () => {
  const { calls, ports } = fakePorts({ releaseFails: true });
  expect(await identityOfRequester(ports)).toBe("the-identity");
  expect(calls).toEqual(["open", "identity:opened", "release:opened"]);
});
