import { expect, it } from "vite-plus/test";
import { bootstrapArgs } from "./dev-dht.ts";

it("a single peer boots with no bootstrap, even when the DHT bound", () => {
  expect(bootstrapArgs({ peers: 1, port: 49737 })).toEqual([undefined, []]);
});

it("a single peer boots with no bootstrap when the DHT has not bound", () => {
  expect(bootstrapArgs({ peers: 1, port: undefined })).toEqual([undefined, []]);
});

it("several peers refuse to start while the DHT has not bound a port", () => {
  const [error, args] = bootstrapArgs({ peers: 2, port: undefined });
  expect([error?.message, args]).toEqual([
    "the local DHT exited before it bound a port, so the dev peers cannot bootstrap",
    undefined,
  ]);
});

it("several peers bootstrap to the port the DHT bound", () => {
  expect(bootstrapArgs({ peers: 2, port: 50001 })).toEqual([
    undefined,
    ["bootstrap=127.0.0.1:50001"],
  ]);
});
