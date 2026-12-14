import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname } from "node:path";
import { expect, test } from "vite-plus/test";
import { setup } from "./isolate-test-home.ts";

const configKeys = [
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "CLAUDE_CONFIG_DIR",
  "ZAMBIL_REPO",
] as const;

test("setup makes a temp folder under the OS temp dir and its teardown removes it", () => {
  const saved = Object.fromEntries(configKeys.map((key) => [key, process.env[key]]));
  try {
    process.env.ZAMBIL_REPO = "/repo";
    const teardown = setup();
    const root = dirname(process.env.XDG_CONFIG_HOME ?? "");
    expect({
      underTmp: root.startsWith(tmpdir()),
      exists: existsSync(root),
      config: process.env.XDG_CONFIG_HOME,
      cache: process.env.XDG_CACHE_HOME,
      claude: process.env.CLAUDE_CONFIG_DIR,
      zambilRepo: process.env.ZAMBIL_REPO,
    }).toEqual({
      underTmp: true,
      exists: true,
      config: `${root}/config`,
      cache: `${root}/cache`,
      claude: `${root}/claude`,
      zambilRepo: undefined,
    });
    teardown();
    expect({ root, exists: existsSync(root) }).toEqual({ root, exists: false });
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
