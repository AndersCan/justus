import { expect, it } from "vite-plus/test";
import { addFakeNode, createFakeDriveStore, createFakeHub } from "../../test/fakes/fake-world";
import { identityMessage } from "../membership/records";
import { createPresence, learnDevices } from "./presence";

it("tells of a phone it learned without waiting for one that does not answer", async () => {
  const hub = createFakeHub();
  const drives = createFakeDriveStore({ hub, node: addFakeNode(hub) });
  const own = await drives.openOwn();
  const [error, signed] = await drives.signAsIdentity(identityMessage(own.key));
  if (error) throw error;
  await own.put(
    "/device.json",
    Buffer.from(
      JSON.stringify({
        identityKey: own.key,
        identityPublicKey: signed.publicKey,
        identitySig: signed.signature,
      }),
    ),
  );
  const presence = createPresence({ lastSeen: [] });
  const events: string[] = [];
  const silent = {
    ...own,
    key: "f".repeat(64),
    async readSmall() {
      await new Promise((resolve) => {
        setTimeout(resolve, 100);
      });
      events.push("gave up");
      return undefined;
    },
  };

  await learnDevices(presence, {
    sources: [
      { memberKey: silent.key, drive: silent },
      { memberKey: own.key, drive: own },
    ],
    timeoutMs: 1_000,
    log() {},
    verify: (proof) => drives.verifyIdentity(proof),
    onLearned: () => events.push("learned"),
  });

  expect(events).toEqual(["learned", "gave up"]);
});
