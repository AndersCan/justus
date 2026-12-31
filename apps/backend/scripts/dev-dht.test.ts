import { expect, it } from "vite-plus/test";
import { bootstrapArgs } from "./dev-dht.ts";

it("a single peer boots with no bootstrap, even when the DHT bound", () => {
  expect(bootstrapArgs({ peers: 1, port: 49737 })).toEqual([]);
});

it("several peers boot with no bootstrap while the DHT has not bound", () => {
  expect(bootstrapArgs({ peers: 2, port: undefined })).toEqual([]);
});

it("several peers bootstrap to the port the DHT bound", () => {
  expect(bootstrapArgs({ peers: 2, port: 50001 })).toEqual(["bootstrap=127.0.0.1:50001"]);
});
