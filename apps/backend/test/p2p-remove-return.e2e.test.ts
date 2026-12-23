/** Somebody removed cannot come back by themselves; the Admin can let them in again, with their photos. */
import { afterEach, expect, it } from "vite-plus/test";
import { addPhoto, ok } from "./p2p-old-drives.helpers.ts";
import type { Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import { albumOfThree, closeAlbums, keyOf, untilLists } from "./video-album.ts";

afterEach(closeAlbums);

const HOUR = 60 * 60_000;
/** How long the Admin's phone must show nothing; a stranger's ask is waited for before it starts. */
const QUIET_MS = 8_000;

interface AskOptions {
  admin: Peer;
  linkEnd: number;
}

async function askThrough(peer: Peer, { admin, linkEnd }: AskOptions): Promise<void> {
  const { folders } = await admin.store.folders();
  const { identityDrive } = admin.store.debugState() as { identityDrive: string };
  await ok(
    peer.store.ask({ code: folders[0]?.invite?.code ?? "", owner: identityDrive, linkEnd }),
  );
}

async function askersOn(admin: Peer): Promise<string[]> {
  const { requests } = await admin.store.requests();
  return requests.map((request) => request.requesterName).toSorted();
}

function untilAskers(admin: Peer, names: string[]): Promise<string[]> {
  const isSame = (found: string[]) => found.join() === names.join();
  return eventually(() => askersOn(admin), isSame, `asks from ${names.join()}`, 20_000);
}

it("a removed person comes back only through a newer link and the Admin's Yes, with their photos", async () => {
  const { net, admin, joiner: ben, third, folderId, thirdFolderId } = await albumOfThree();
  let cy = third;
  const oldEnd = Date.now() + HOUR;
  await ok(admin.store.saveInviteLink(folderId, oldEnd));
  await addPhoto(cy, thirdFolderId, "c1.jpg", 30);
  for (const peer of [admin, ben, cy]) await untilLists(peer, ["a.jpg", "c1.jpg"]);

  await ok(admin.store.removeMember(folderId, await keyOf(admin, "Cy")));
  for (const peer of [admin, ben]) await untilLists(peer, ["a.jpg"]);
  await eventually(
    () => cy.store.folders(),
    ({ folders }) => folders[0]?.notice?.kind === "removed",
    "Cy hears it",
  );

  // The old link: a stranger's ask arrives, Cy's does not.
  await askThrough(cy, { admin, linkEnd: oldEnd });
  const dee = await net.peer("Dee");
  await askThrough(dee, { admin, linkEnd: oldEnd });
  await untilAskers(admin, ["Dee"]);
  const quietUntil = Date.now() + QUIET_MS;
  while (Date.now() < quietUntil) {
    expect(await askersOn(admin)).toEqual(["Dee"]);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // A link made after the Remove: the Admin sees who it is, and says yes.
  const newEnd = Date.now() + 2 * HOUR;
  await ok(admin.store.saveInviteLink(folderId, newEnd));
  await askThrough(cy, { admin, linkEnd: newEnd });
  await untilAskers(admin, ["Cy", "Dee"]);
  const { requests } = await admin.store.requests();
  const again = requests.find((request) => request.requesterName === "Cy");
  expect(again?.removedEarlier?.name).toBe("Cy");
  await ok(
    admin.store.respond(folderId, again?.requesterKey ?? "", true, "member", {
      askedBy: again?.requesterIdentity,
    }),
  );
  const { folders } = await eventually(
    () => cy.store.folders(),
    (found) => found.folders[0]?.role === "member" && !found.folders[0].notice,
    "Cy is a member again",
  );
  expect(folders).toHaveLength(1);

  await addPhoto(cy, folders[0]?.id ?? "", "c2.jpg", 31);
  const everything = ["a.jpg", "c1.jpg", "c2.jpg"];
  for (const peer of [admin, ben, cy]) await untilLists(peer, everything);

  const dir = cy.storageDir;
  await cy.stop();
  cy = await net.peer("Cy", dir);
  const back = (await cy.store.folders()).folders;
  expect(back.map(({ role, notice }) => ({ role, notice }))).toEqual([
    { role: "member", notice: undefined },
  ]);
  await addPhoto(cy, back[0]?.id ?? "", "c3.jpg", 32);
  for (const peer of [admin, ben, cy]) await untilLists(peer, [...everything, "c3.jpg"]);
}, 240_000);
