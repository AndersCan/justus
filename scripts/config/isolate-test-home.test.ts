import { expect, test } from "vite-plus/test";
import { isolateTestHome } from "./isolate-test-home.ts";

const configKeys = [
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "CLAUDE_CONFIG_DIR",
  "ZAMBIL_REPO",
  "PLAYWRIGHT_BROWSERS_PATH",
] as const;

test("points the config folders into the temp folder and unsets ZAMBIL_REPO", () => {
  const variables: NodeJS.ProcessEnv = { ZAMBIL_REPO: "/repo", HOME: "/home/tester" };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "darwin",
  });
  expect(variables).toEqual({
    XDG_CONFIG_HOME: "/t/config",
    XDG_CACHE_HOME: "/t/cache",
    CLAUDE_CONFIG_DIR: "/t/claude",
    HOME: "/home/tester",
  });
});

test("returns a teardown that removes the temp folder", () => {
  const removed: string[] = [];
  const teardown = isolateTestHome({
    variables: {},
    makeTempFolder: () => "/t",
    removeFolder: (path) => removed.push(path),
    platform: "darwin",
  });
  expect(removed).toEqual([]);
  teardown();
  expect(removed).toEqual(["/t"]);
});

test("writes to process.env when no variables are given", () => {
  const saved = Object.fromEntries(configKeys.map((key) => [key, process.env[key]]));
  try {
    process.env.ZAMBIL_REPO = "/repo";
    delete process.env.PLAYWRIGHT_BROWSERS_PATH;
    isolateTestHome({
      makeTempFolder: () => "/t",
      removeFolder: () => {},
      platform: "darwin",
    });
    expect(Object.fromEntries(configKeys.map((key) => [key, process.env[key]]))).toEqual({
      XDG_CONFIG_HOME: "/t/config",
      XDG_CACHE_HOME: "/t/cache",
      CLAUDE_CONFIG_DIR: "/t/claude",
      ZAMBIL_REPO: undefined,
      PLAYWRIGHT_BROWSERS_PATH: undefined,
    });
  } finally {
    for (const key of configKeys) {
      if (saved[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = saved[key];
      }
    }
  }
});

test("on linux pins Playwright browsers to the old XDG cache folder", () => {
  const variables: NodeJS.ProcessEnv = { XDG_CACHE_HOME: "/cache", HOME: "/home/tester" };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "linux",
  });
  expect(variables).toEqual({
    XDG_CONFIG_HOME: "/t/config",
    XDG_CACHE_HOME: "/t/cache",
    CLAUDE_CONFIG_DIR: "/t/claude",
    HOME: "/home/tester",
    PLAYWRIGHT_BROWSERS_PATH: "/cache/ms-playwright",
  });
});

test("on linux without XDG_CACHE_HOME pins Playwright browsers to HOME/.cache", () => {
  const variables: NodeJS.ProcessEnv = { HOME: "/home/tester" };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "linux",
  });
  expect(variables).toEqual({
    XDG_CONFIG_HOME: "/t/config",
    XDG_CACHE_HOME: "/t/cache",
    CLAUDE_CONFIG_DIR: "/t/claude",
    HOME: "/home/tester",
    PLAYWRIGHT_BROWSERS_PATH: "/home/tester/.cache/ms-playwright",
  });
});

test("on linux treats an empty XDG_CACHE_HOME as unset and falls back to HOME/.cache", () => {
  const variables: NodeJS.ProcessEnv = { XDG_CACHE_HOME: "", HOME: "/home/tester" };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "linux",
  });
  expect(variables.PLAYWRIGHT_BROWSERS_PATH).toBe("/home/tester/.cache/ms-playwright");
});

test("on linux pins Playwright browsers when PLAYWRIGHT_BROWSERS_PATH is empty", () => {
  const variables: NodeJS.ProcessEnv = {
    PLAYWRIGHT_BROWSERS_PATH: "",
    XDG_CACHE_HOME: "/cache",
    HOME: "/home/tester",
  };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "linux",
  });
  expect(variables.PLAYWRIGHT_BROWSERS_PATH).toBe("/cache/ms-playwright");
});

test("on linux keeps a PLAYWRIGHT_BROWSERS_PATH of 0", () => {
  const variables: NodeJS.ProcessEnv = {
    PLAYWRIGHT_BROWSERS_PATH: "0",
    XDG_CACHE_HOME: "/cache",
    HOME: "/home/tester",
  };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "linux",
  });
  expect(variables.PLAYWRIGHT_BROWSERS_PATH).toBe("0");
});

test("on darwin leaves PLAYWRIGHT_BROWSERS_PATH unset", () => {
  const variables: NodeJS.ProcessEnv = { XDG_CACHE_HOME: "/cache", HOME: "/home/tester" };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "darwin",
  });
  expect(variables).not.toHaveProperty("PLAYWRIGHT_BROWSERS_PATH");
});

test("on linux keeps an existing PLAYWRIGHT_BROWSERS_PATH", () => {
  const variables: NodeJS.ProcessEnv = {
    PLAYWRIGHT_BROWSERS_PATH: "/browsers",
    XDG_CACHE_HOME: "/cache",
    HOME: "/home/tester",
  };
  isolateTestHome({
    variables,
    makeTempFolder: () => "/t",
    removeFolder: () => {},
    platform: "linux",
  });
  expect(variables.PLAYWRIGHT_BROWSERS_PATH).toBe("/browsers");
});
