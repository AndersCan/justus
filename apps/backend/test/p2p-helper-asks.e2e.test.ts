/** Real phones: somebody asks while the Admin's phone is off, and the helper brings the ask. */
import { afterEach, expect, it } from "vite-plus/test";
import { connectionsWith, identityOf, nameHelper } from "./help-messages.ts";
import { albumIn, askToJoin, type Line, sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { cutLine, eventually, realNet, type Net } from "./real-peers.ts";

const nets: Net[] = [];

afterEach(async () => {
  await Promise.all(nets.splice(0).map((net) => net.destroy()));
});

function timesLogged(peer: Peer, event: string): number {
  return peer.events.filter((each) => each.event === event).length;
}

/** `admin` names `helper`, and hears whose asks it keeps. */
async function named(admin: Peer, helper: Peer): Promise<void> {
  const before = timesLogged(helper, "helper.handedOver");
  const told = new Set<number>();
  expect((await admin.store.setHelper({ identity: identityOf(helper) }))[0]).toBeNull();
  await eventually(
    async () => {
      await nameHelper(admin, { helper: identityOf(helper), told });
      return timesLogged(helper, "helper.handedOver");
    },
    (times) => times > before,
    "the helper's answer to the Admin",
    30_000,
  );
}

/** Who got an identity drive that is not their own from a phone that is not its owner. */
function strangersServed(peers: readonly Peer[]): string[] {
  const names = new Map(peers.map((peer) => [identityOf(peer), peer.name]));
  return peers.flatMap(({ name, answers, store }) =>
    answers.flatMap(({ identity, drive, isServed }) => {
      const isIdentityDrive = drive !== undefined && names.has(drive);
      const isOwn = drive === store.identity() || drive === identity;
      if (!isServed || !isIdentityDrive || isOwn) return [];
      return [`${name} gave ${names.get(drive)} to ${names.get(identity ?? "")}`];
    }),
  );
}

it("an ask made while the Admin is off outlives the asker's stop and the helper's restart", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin, joiner: helper, folderId, shareKey } = await sharedAlbum(net, "Ada", "Mac");
  await named(admin, helper);
  await admin.stop();

  const asker = await net.peer("Zoe");
  await askToJoin(admin, folderId, asker);
  await eventually(
    async () => timesLogged(helper, "helper.ask"),
    Boolean,
    "the ask on the helper",
    30_000,
  );
  await asker.stop();
  await helper.stop();
  const helperAgain = await net.peer("Mac", helper.storageDir);
  const adminAgain = await net.peer("Ada", admin.storageDir);
  await named(adminAgain, helperAgain);

  const { requests } = await eventually(
    () => adminAgain.store.requests(),
    (waiting) => waiting.requests.length > 0,
    "the ask on the Admin",
  );
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({
    requesterName: "Zoe",
    requesterIdentity: identityOf(asker),
    viaInvite: true,
  });

  // The two meet: the ask on the asker's own drive is the same one.
  const askerAgain = await net.peer("Zoe", asker.storageDir);
  await eventually(
    async () => timesLogged(askerAgain, "answer.received"),
    Boolean,
    "the asker and the Admin to meet",
    30_000,
  );
  const [waiting] = requests;
  expect((await adminAgain.store.requests()).requests).toEqual([waiting]);

  const key = waiting?.requesterKey ?? "";
  expect(await adminAgain.store.respond(folderId, key, true, "member")).toEqual([
    null,
    { ok: true },
  ]);
  await eventually(
    () => albumIn(askerAgain.store, shareKey),
    (album) => album?.role === "member",
    "the asker in the album",
    30_000,
  );
  await named(adminAgain, helperAgain);
  expect((await adminAgain.store.requests()).requests).toEqual([]);
  const everybody = [admin, helper, asker, adminAgain, helperAgain, askerAgain];
  expect(strangersServed(everybody)).toEqual([]);
}, 180_000);

it("shows an ask made just after the asker's line to the Admin was cut", async () => {
  const net = await realNet();
  nets.push(net);
  const { admin, joiner: helper, folderId } = await sharedAlbum(net, "Ada", "Mac");
  await named(admin, helper);
  const lines: Line[] = [];
  const asker = await net.peer("Zoe", undefined, { onLine: (line) => void lines.push(line) });
  async function askers(): Promise<string[]> {
    const { requests } = await admin.store.requests();
    return requests.map(({ requesterName }) => requesterName);
  }
  // The Admin's phone knows who this is, and its copy of the asker's drive is level.
  await askToJoin(admin, folderId, asker);
  await eventually(askers, (names) => names.length === 1, "the first ask on the Admin", 30_000);
  const { folders } = await admin.store.folders();
  const code = folders.find(({ id }) => id === folderId)?.invite?.code ?? "";
  expect(await asker.store.cancelAsk(code)).toEqual([null, { ok: true }]);
  await eventually(askers, (names) => names.length === 0, "the first ask to end", 30_000);
  const own = await asker.drives.openOwn();
  const [, copy] = await admin.drives.open(own.key, { timeoutMs: 5_000 });
  const versionOfCopy = async () => copy?.version();
  await eventually(versionOfCopy, (version) => version === own.version(), "a level copy", 30_000);

  const adminKey = admin.network.peerKey();
  for (const line of lines) {
    if (Buffer.from(line.remotePublicKey).toString("hex") === adminKey) cutLine(line);
  }
  const relays = timesLogged(helper, "helper.handedOver");
  await askToJoin(admin, folderId, asker);
  await eventually(
    async () => timesLogged(helper, "helper.handedOver"),
    (times) => times > relays,
    "the helper to hand on the ask",
    30_000,
  );
  await eventually(askers, (names) => names.length === 1, "the ask through the helper", 5_000);
  expect(await askers()).toEqual(["Zoe"]);
  // Still from the helper: the copy here is as old as the line's cut.
  expect(copy?.version()).toBeLessThan(own.version());
  expect(connectionsWith(admin, identityOf(asker))).toHaveLength(1);
}, 120_000);
