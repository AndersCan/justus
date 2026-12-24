import { EventEmitter } from "node:events";
import type { Server } from "node:http";
import net from "node:net";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createWorkletRuntime } from "@ekrooh/bare/runtime";

const servers = vi.hoisted((): Server[] => []);

// The bare-* builtins only exist in the Bare runtime; map them to Node ones.
vi.mock("bare-fs", async () => ({ default: await import("node:fs") }));
vi.mock("bare-path", async () => ({ default: await import("node:path") }));
vi.mock("bare-http1", async () => {
  const http = await import("node:http");
  const createServer = (handler: Parameters<typeof http.createServer>[1]) => {
    const server = http.createServer(handler);
    servers.push(server);
    return server;
  };
  return { default: { ...http, createServer } };
});
vi.mock("bare-os", async () => ({ default: await import("node:os") }));
vi.mock("bare-encoding", async () => await import("node:util"));
// blake2b-256 is not in OpenSSL; any stable digest serves the loopback gate.
vi.mock("bare-crypto", async () => {
  const crypto = await import("node:crypto");
  const createHash = (algorithm: string) =>
    crypto.createHash(algorithm === "blake2b-256" ? "sha256" : algorithm);
  return { default: { ...crypto, createHash } };
});
vi.mock("bare-ws", () => ({ default: { Server: { handshake() {} }, Socket: class {} } }));
vi.mock("bare-inspect", () => ({ default: String }));
vi.mock("bare-structured-clone", () => ({ default: structuredClone }));

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
  servers.length = 0;
});

async function startApp() {
  const app = new EventEmitter();
  vi.stubGlobal("Bare", app);
  const runtime = createWorkletRuntime({ port: 0 });
  cleanups.push(() => runtime.close());
  const { origin } = await runtime.start();
  return {
    app,
    runtime,
    answers: () =>
      fetch(origin).then(
        () => true,
        () => false,
      ),
  };
}

/** iOS takes the listening socket of a suspended app, and nothing in the process hears of it. */
function loseListeningSocket() {
  const handle = Reflect.get(servers[0], "_handle") as { close(): void };
  handle.close();
  servers[0].closeAllConnections();
}

test("a phone that returns to the app gets its server back on the same port", async () => {
  const { app, answers } = await startApp();
  expect(await answers()).toBe(true);
  loseListeningSocket();
  expect(await answers()).toBe(false);
  app.emit("resume");
  await vi.waitFor(async () => expect(await answers()).toBe(true));
});

test("a server that kept its socket is left alone", async () => {
  const { app, answers } = await startApp();
  app.emit("suspend");
  app.emit("resume");
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(servers).toHaveLength(1);
  expect(await answers()).toBe(true);
});

test("an app closed while its server comes back stays closed", async () => {
  const { app, runtime, answers } = await startApp();
  loseListeningSocket();
  app.emit("resume");
  runtime.close();
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(await answers()).toBe(false);
});

test("a port that was taken for a while is used again on the next return", async () => {
  const { app, runtime, answers } = await startApp();
  const { port } = await runtime.start();
  loseListeningSocket();
  const other = net.createServer((socket) => socket.destroy()).listen(port, "127.0.0.1");
  cleanups.push(() => other.close());
  const failed = vi.spyOn(console, "error").mockImplementation(() => {});
  app.emit("resume");
  await vi.waitFor(() => expect(failed).toHaveBeenCalled(), { timeout: 10_000 });
  failed.mockRestore();
  await new Promise((resolve) => other.close(resolve));
  app.emit("resume");
  await vi.waitFor(async () => expect(await answers()).toBe(true), { timeout: 5_000 });
}, 20_000);
