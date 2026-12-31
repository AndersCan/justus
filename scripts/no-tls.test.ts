import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

/**
 * This build ships without TLS: bare-tls and bare-https must stay out of the
 * lockfile, and the patched bare-ws must refuse secure sockets instead of
 * opening them as plain ones (patches/bare-ws@3.2.0.patch).
 */

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const requireFromRoot = createRequire(join(root, "package.json"));

test("the lockfile has no bare-tls or bare-https package", () => {
  const lock = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
  expect(lock).not.toMatch(/bare-tls@/);
  expect(lock).not.toMatch(/bare-https@/);
});

/**
 * Loads the patched bare-ws in Node with its Bare-only dependencies stubbed.
 * Only the constructor checks run, so the stubs are never used.
 */
test("the patched bare-ws throws for secure sockets and servers", () => {
  const libDir = join(root, "node_modules", "bare-ws", "lib");
  function Stub() {}
  const stubs: Record<string, unknown> = {
    "bare-stream": { Duplex: Stub, isWritable: () => false },
    "bare-events": Stub,
    "bare-http1": { createServer: () => ({}), request: () => ({}) },
    "bare-crypto": {},
  };
  const Module = requireFromRoot("node:module");
  const load = Module._load;
  Module._load = function (request: string, ...rest: unknown[]) {
    if (request in stubs) return stubs[request];
    return load.call(this, request, ...rest);
  };
  try {
    const libRequire = createRequire(join(libDir, "index.js"));
    const WebSocket = libRequire(join(libDir, "socket.js"));
    const WebSocketServer = libRequire(join(libDir, "server.js"));
    const message = /TLS is not available/;
    expect(() => new WebSocketServer({ secure: true })).toThrow(message);
    expect(() => new WebSocket("wss://example.invalid/")).toThrow(message);
    expect(() => new WebSocket("https://example.invalid/")).toThrow(message);
    expect(() => new WebSocket({ secure: true, host: "example.invalid" })).toThrow(message);
  } finally {
    Module._load = load;
  }
});
