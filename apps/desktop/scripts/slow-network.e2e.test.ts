import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "vite-plus/test";

const NETWORK = path.resolve(import.meta.dirname, "../../../e2e/video-in-app/slow-network.ts");
const PLAY = `
Object.defineProperty(process, "platform", { value: "darwin" });
const { slowNetwork, restoreNetwork } = await import(${JSON.stringify(NETWORK)});
try {
  slowNetwork();
} catch (error) {
  console.log(error.message);
} finally {
  restoreNetwork();
}
`;

test("on someone's own Mac the firewall is left as it is", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "justus-slow-network-"));
  try {
    const calls = path.join(folder, "calls");
    writeFileSync(path.join(folder, "sudo"), `#!/bin/sh\necho "$@" >> "${calls}"\n`, {
      mode: 0o755,
    });
    const env = { ...process.env, CI: "", PATH: `${folder}:${process.env.PATH}` };
    const args = ["--input-type=module", "-e", PLAY];
    const { stdout } = spawnSync(process.execPath, args, { env, encoding: "utf8" });
    expect(stdout).toContain("only in CI");
    expect(existsSync(calls)).toBe(false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
