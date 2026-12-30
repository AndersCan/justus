import {
  chooseSimulator,
  flowFor,
  iosCaptureNames,
  listeningPort,
  pageFile,
} from "./maestro-ios-lib.ts";
import { describe, expect, test } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface DeviceOptions {
  state?: string;
}

function device(name: string, options: DeviceOptions = {}) {
  return { name, state: options.state ?? "Shutdown", udid: name };
}

const newest = "com.apple.CoreSimulator.SimRuntime.iOS-26-0";
const list = {
  devices: {
    "com.apple.CoreSimulator.SimRuntime.iOS-18-0": [device("iPhone 16")],
    [newest]: [
      device("iPhone SE (3rd generation)"),
      device("iPhone 17"),
      device("iPhone 17 Pro", { state: "Booted" }),
      device("iPad Pro 13-inch"),
    ],
  },
};

describe("flowFor", () => {
  test("picks the store captures, the invite page, the iPad share or the iPhone first run", () => {
    expect(flowFor({ ipad: false, invite: false, captures: true })).toBe(
      ".maestro/ios/store-captures.yaml",
    );
    expect(flowFor({ ipad: false, invite: true, captures: false })).toBe(
      ".maestro/ios/invite-page.yaml",
    );
    expect(flowFor({ ipad: true, invite: false, captures: false })).toBe(
      ".maestro/ios/ipad-share.yaml",
    );
    expect(flowFor({ ipad: false, invite: false, captures: false })).toBe(
      ".maestro/flows/first-run.yaml",
    );
  });
});

describe("chooseSimulator", () => {
  test("uses the newest runtime and prefers a booted iPhone", () => {
    expect(chooseSimulator(list, { ipad: false })?.name).toBe("iPhone 17 Pro");
  });

  test("takes the first iPhone of the newest runtime when none is booted", () => {
    const shut = {
      devices: { [newest]: [device("iPhone SE (3rd generation)"), device("iPhone 17")] },
    };
    expect(chooseSimulator(shut, { ipad: false })).toEqual({
      name: "iPhone 17",
      state: "Shutdown",
      udid: "iPhone 17",
      runtime: newest,
    });
  });

  test("largest prefers a Pro Max over a booted iPhone", () => {
    const withProMax = {
      devices: {
        [newest]: [device("iPhone 17 Pro", { state: "Booted" }), device("iPhone 17 Pro Max")],
      },
    };
    expect(chooseSimulator(withProMax, { ipad: false, largest: true })?.name).toBe(
      "iPhone 17 Pro Max",
    );
  });

  test("largest falls back to the other iPhones when there is no Pro Max", () => {
    expect(chooseSimulator(list, { ipad: false, largest: true })?.name).toBe("iPhone 17 Pro");
  });

  test("picks an iPad only for ipad", () => {
    expect(chooseSimulator(list, { ipad: true })?.name).toBe("iPad Pro 13-inch");
  });

  test("returns undefined when no runtime has the device", () => {
    const none = { devices: { [newest]: [device("iPad Pro 13-inch")] } };
    expect(chooseSimulator(none, { ipad: false })).toBeUndefined();
  });
});

describe("pageFile", () => {
  const publicDir = join("/site", "public");
  const files = new Set([join(publicDir, "app.js"), join(publicDir, "join", "index.html")]);
  function isFile(file: string) {
    return files.has(file);
  }

  test("serves a file, and index.html for a directory", () => {
    expect(pageFile(publicDir, { pathname: "/justus/app.js", isFile })).toBe(
      join(publicDir, "app.js"),
    );
    expect(pageFile(publicDir, { pathname: "/justus/join/", isFile })).toBe(
      join(publicDir, "join", "index.html"),
    );
  });

  test("answers nothing for a missing file, the bare prefix, or a path outside /justus/", () => {
    expect(pageFile(publicDir, { pathname: "/justus/missing.js", isFile })).toBeUndefined();
    expect(pageFile(publicDir, { pathname: "/justus/", isFile })).toBeUndefined();
    expect(pageFile(publicDir, { pathname: "/app.js", isFile })).toBeUndefined();
  });

  test("refuses a path that climbs out of the public directory", () => {
    expect(
      pageFile(publicDir, { pathname: "/justus/../secret.txt", isFile: () => true }),
    ).toBeUndefined();
  });
});

describe("listeningPort", () => {
  test("returns the port of a TCP address", () => {
    const server = {
      address: () => ({ address: "127.0.0.1", family: "IPv4", port: 4321 }),
    };
    expect(listeningPort(server)).toBe(4321);
  });

  test("returns undefined when there is no address", () => {
    expect(listeningPort({ address: () => null })).toBeUndefined();
  });

  test("returns undefined for a pipe path", () => {
    expect(listeningPort({ address: () => "/tmp/invite.sock" })).toBeUndefined();
  });
});

describe("iosCaptureNames", () => {
  test("are the listing captures the iOS flow writes, never help", () => {
    const listing = JSON.parse(
      readFileSync(new URL("../store-listing.json", import.meta.url), "utf8"),
    );
    const listed: string[] = listing.images.flatMap((image: { capture?: string }) =>
      image.capture ? [image.capture] : [],
    );
    expect({
      names: iosCaptureNames,
      listed: listed.filter((name) => iosCaptureNames.includes(name)),
    }).toEqual({
      names: ["settings", "originals"],
      listed: ["settings", "originals"],
    });
  });
});
