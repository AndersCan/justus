/** Two members who were never on together meet once the Admin's phone is off for good. */
import { afterEach, describe, it } from "vite-plus/test";
import { noAnswerWithin } from "../src/adapters/drive-range.ts";
import type { Drive, DriveStore } from "../src/ports/drive-store.ts";
import { addPhoto, letIn } from "./p2p-old-drives.helpers.ts";
import { albumIn, sharedAlbum, type Peer } from "./p2p-scenarios.ts";
import { eventually } from "./real-peers.ts";
import { albumNet, closeAlbums, servers } from "./video-album.ts";

afterEach(closeAlbums);

/** What a phone shows when each photo it lists is opened: photo name to its own bytes, the last three, "21,22,23". */
async function openedOn(phone: Peer): Promise<Record<string, string>> {
  const photos = await phone.store.list({ all: true });
  const opened = await Promise.all(
    photos.map(async ({ name, url }) => {
      const answer = await servers.get(phone.name)?.get(new URL(url).pathname);
      if (answer === undefined || answer.status >= 300) return [name, "nothing"] as const;
      const ownBytes = new Uint8Array(answer.body).slice(-3);
      return [name, ownBytes.join()] as const;
    }),
  );
  return Object.fromEntries(opened);
}

/** Every phone in `phones` opens every photo in `photos`, name to bytes, and lists no other. */
async function untilOpen(phones: Peer[], photos: Record<string, string>): Promise<void> {
  const wanted = Object.entries(photos);
  for (const phone of phones) {
    await eventually(
      () => openedOn(phone),
      (opened) =>
        Object.keys(opened).length === wanted.length &&
        wanted.every(([name, bytes]) => opened[name] === bytes),
      `${phone.name} opens ${Object.keys(photos).join()}`,
      40_000,
    );
  }
}

interface SmallFile {
  path: string;
  text: string | undefined;
}

type IsHidden = (file: SmallFile) => boolean;

/**
 * For the app on `phone`, what `isHidden` names has not arrived: a read that must have the newest version throws,
 * as in the real drive. Returns the texts kept from the app so far.
 */
function hideFrom(phone: Peer, isHidden: IsHidden): Set<string> {
  const kept = new Set<string>();
  const open = phone.drives.open.bind(phone.drives);
  phone.drives.open = async (...args: Parameters<DriveStore["open"]>) => {
    const opened = await open(...args);
    const drive = opened[1];
    if (drive) {
      const readSmall = drive.readSmall.bind(drive);
      drive.readSmall = async (...asked: Parameters<Drive["readSmall"]>) => {
        const [path, , options] = asked;
        const text = await readSmall(...asked);
        if (!isHidden({ path, text })) return text;
        if (text !== undefined) kept.add(text);
        if (options?.older === false) throw noAnswerWithin(options.timeoutMs);
        return undefined;
      };
    }
    return opened;
  };
  return kept;
}

const isCysDevice: IsHidden = ({ path, text = "" }) =>
  path === "/device.json" && text.includes('"Cy"');
const isMemberList: IsHidden = ({ path }) => path === "/members.json";

interface MeetOptions {
  /** What Ben's phone did not get to read before the Admin's phone went off. */
  isUnread: IsHidden;
}

async function meetWithoutAda({ isUnread }: MeetOptions) {
  let isAdaOff = false;
  let unread = new Set<string>();
  const net = await albumNet((peer) => {
    if (peer.name === "Ben") unread = hideFrom(peer, (file) => !isAdaOff && isUnread(file));
  });
  /** Cy's phone was off when Ben came in, so only the Admin's can bring Ben the list with his name. */
  function isBensListHere(): boolean {
    return [...unread].some((text) => text.includes('"Ben"'));
  }
  const {
    admin: ada,
    joiner: cy,
    folderId: adaFolder,
    shareKey,
    joinerFolderId,
  } = await sharedAlbum(net, "Ada", "Cy");
  // `sharedAlbum` gives Ada this one.
  const before = { "a.jpg": "211,2,3", "cy.jpg": "21,22,23" };
  await addPhoto(cy, joinerFolderId, "cy.jpg", 21);
  await untilOpen([ada, cy], before);
  await cy.stop();

  const ben = await net.peer("Ben");
  const { folders } = await ada.store.folders();
  await letIn(ada, ben, adaFolder, folders[0]?.invite?.code ?? "");
  const joined = await eventually(
    () => albumIn(ben.store, shareKey),
    (album) =>
      album !== undefined &&
      !album.pending &&
      (isUnread === isMemberList ? isBensListHere() : album.role === "member"),
    "Ben in the album",
  );
  const folderId = joined?.id ?? "";
  await ada.stop();
  isAdaOff = true;

  const cyAgain = await net.peer("Cy", cy.storageDir);
  await addPhoto(cyAgain, joinerFolderId, "cy2.jpg", 41);
  await eventually(
    () => albumIn(ben.store, shareKey),
    // The app takes no photo before it knows the album's kind, which Cy's phone can bring too.
    (album) => album?.role === "member" && album.kind !== "unread",
    "Ben a Collaborator who can add",
  );
  await addPhoto(ben, folderId, "ben.jpg", 61);
  const photos = { ...before, "cy2.jpg": "41,42,43", "ben.jpg": "61,62,63" };
  return { net, photos, ben, cy: cyAgain, benFolder: folderId, cyFolder: joinerFolderId };
}

describe("two members who meet for the first time with the Admin's phone off for good", () => {
  it("get each other's photos, also after both restart", async () => {
    const met = await meetWithoutAda({ isUnread: () => false });
    await untilOpen([met.ben, met.cy], met.photos);
    await met.ben.stop();
    await met.cy.stop();

    const ben = await met.net.peer("Ben", met.ben.storageDir);
    const cy = await met.net.peer("Cy", met.cy.storageDir);
    await addPhoto(ben, met.benFolder, "late-ben.jpg", 81);
    await addPhoto(cy, met.cyFolder, "late-cy.jpg", 101);
    await untilOpen([ben, cy], {
      ...met.photos,
      "late-ben.jpg": "81,82,83",
      "late-cy.jpg": "101,102,103",
    });
  }, 240_000);

  it.each([
    { file: "the other's device file", isUnread: isCysDevice },
    { file: "the list of members", isUnread: isMemberList },
  ])(
    "get each other's photos when the new one had not read $file",
    async ({ isUnread }) => {
      const met = await meetWithoutAda({ isUnread });
      await untilOpen([met.ben, met.cy], met.photos);
    },
    240_000,
  );
});
