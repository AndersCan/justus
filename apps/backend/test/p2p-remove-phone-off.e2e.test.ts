/** Remove, when the person's phone went off before the Admin's phone had read all of their drive. */
import { afterEach, expect, it } from "vite-plus/test";
import { sharedAlbum } from "./p2p-scenarios.ts";
import { eventually, realNet, type Net } from "./real-peers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

it("a person whose phone goes off right after they are let in can be removed, and hears it when back", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin, joiner, folderId } = await sharedAlbum(net);
  await joiner.stop();
  const { members } = await admin.store.status();
  const joinersKey = members.find((member: { name: string }) => member.name === "Desktop")?.key;
  if (joinersKey === undefined) throw new Error("Desktop is not in the album");

  expect((await admin.store.removeMember(folderId, joinersKey))[0]).toBeNull();
  const after = await admin.store.status();
  expect(after.members.map((member: { name: string }) => member.name)).not.toContain("Desktop");

  const back = await net.peer("Desktop", joiner.storageDir);
  await eventually(
    () => back.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    "Desktop hears it",
    30_000,
  );
}, 90_000);
