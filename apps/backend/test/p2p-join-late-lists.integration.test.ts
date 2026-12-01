/**
 * An Admin's lists that land after the joiner's first read of
 * `/members.json` still make the joiner a Collaborator, without a restart.
 */
import { afterEach, expect, it } from "vite-plus/test";
import { eventually, realNet, type Net } from "./real-peers.ts";

const nets: Net[] = [];
afterEach(async () => {
  for (const net of nets.splice(0)) await net.destroy();
});

it("a phone whose first list read came up empty becomes a Collaborator without a restart", async () => {
  const net = await realNet();
  nets.push(net);
  const ada = await net.peer("Ada");
  const dee = await net.peer("Dee");
  const { id, shareKey, invite } = (await ada.store.createFolder("Summer"))[1]!.folder;

  const open = dee.drives.open.bind(dee.drives);
  let missed = false;
  dee.drives.open = async (key, options) => {
    const opened = await open(key, options);
    const drive = opened[1];
    if (drive && key === shareKey) {
      let watching = false;
      const onChange = drive.onChange.bind(drive);
      drive.onChange = (cb) => {
        watching = true;
        return onChange(cb);
      };
      const read = drive.readSmall.bind(drive);
      drive.readSmall = async (path, ...rest) => {
        if (path !== "/members.json" || watching) return read(path, ...rest);
        if (!missed) {
          missed = true;
          await drive.update();
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
        return undefined;
      };
    }
    return opened;
  };

  await dee.store.ask({
    code: invite!.code,
    owner: (ada.store.debugState() as { identityDrive: string }).identityDrive,
  });
  const { requests } = await eventually(
    () => ada.store.requests(),
    (r) => r.requests.length > 0,
    "ask",
    20_000,
  );
  expect((await ada.store.respond(id, requests[0]!.requesterKey, true, "member"))[0]).toBeNull();

  const album = await eventually(
    async () => (await dee.store.folders()).folders[0],
    (f) => !!f,
    "album shows",
    20_000,
  );
  await eventually(
    async () => (await dee.store.folders()).folders[0]!.role,
    (role) => role === "member",
    "role member",
    10_000,
  );
  expect(missed).toBe(true);
  expect((await dee.store.addBytes("d.jpg", new Uint8Array([1, 2, 3]), album!.id))[0]).toBeNull();
}, 60_000);
