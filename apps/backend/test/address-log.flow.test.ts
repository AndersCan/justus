import { expect, it } from "vite-plus/test";
import { emptyAddressLog, watchAddresses, type UdxLike } from "../src/adapters/address-log.ts";
// @ts-expect-error: udx-native ships no types
import UDX from "udx-native";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

it("a watched stream still hands its first bytes to whoever listens later", async () => {
  const log = emptyAddressLog();
  const udx = watchAddresses(new UDX() as UdxLike, log);
  const near = udx.createSocket();
  near.bind(0, "127.0.0.1");
  const far = udx.createSocket();
  far.bind(0, "127.0.0.1");
  const a = udx.createStream(1);
  const b = udx.createStream(2);
  a.connect(near, 2, far.address().port, "127.0.0.1");
  b.connect(far, 1, near.address().port, "127.0.0.1");

  b.write(Buffer.from("hello"));
  await sleep(200);
  expect(Object.keys(log.streams).sort()).toEqual(
    [`127.0.0.1:${near.address().port}`, `127.0.0.1:${far.address().port}`].sort(),
  );
  let got = "";
  a.on("data", (chunk: Buffer) => (got += chunk));
  await sleep(200);

  a.destroy();
  b.destroy();
  await sleep(50);
  await near.close();
  await far.close();
  expect(got).toBe("hello");
});
