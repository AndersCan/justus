/** Remove, when the person's phone went off before the Admin's phone had read all of their drive. */
import { afterEach, expect, it } from "vite-plus/test";
import { sharedAlbum } from "./p2p-scenarios.ts";
import { realNet, type Net } from "./real-peers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

it("Remove ends when the person's phone goes off right after they are let in", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin, joiner, folderId, shareKey } = await sharedAlbum(net);
  await joiner.stop();
  const { members } = await admin.store.status();
  const joinersKey = members.find((member: { name: string }) => member.name === "Desktop")?.key;
  if (joinersKey === undefined) throw new Error("Desktop is not in the album");

  expect((await admin.store.removeMember(folderId, joinersKey))[0]).toBeNull();
  const { folders } = await admin.store.folders();
  // The album moved to drives the person removed has no key for.
  expect(folders.find((folder: { id: string }) => folder.id === folderId)?.shareKey).not.toBe(
    shareKey,
  );
}, 90_000);
