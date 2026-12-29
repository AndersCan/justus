import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { TELL_SETTLE_MS } from "../devices/news-teller";
import {
  type AlbumPlaceMessage,
  type AlbumPlaces,
  createAlbumPlaces,
  GIVE_AGAIN_MS,
  type PlaceOfPhone,
  type WantedPlace,
} from "./album-places";

const [ADA, PHONE] = ["ada", "phone"];
const PLACE = { album: "trip", drive: "own-drive" };
const MESSAGE: AlbumPlaceMessage = { kind: "newPhoneDrive", ...PLACE };

let wanted: WantedPlace[];
let connected: { conn: number; identity: string }[];
let sent: { conn: number; message: AlbumPlaceMessage }[];
let asked: PlaceOfPhone[];
let give: () => Promise<boolean>;
let places: AlbumPlaces;

beforeEach(() => {
  vi.useFakeTimers();
  wanted = [];
  connected = [];
  sent = [];
  asked = [];
  give = () => Promise.resolve(true);
  places = createAlbumPlaces({
    ownIdentity: () => "self",
    connections: () => connected,
    provenIdentity: (conn) =>
      Promise.resolve(connected.find((each) => each.conn === conn)?.identity),
    send: (conn, message) => sent.push({ conn, message }) > 0,
    wanted: () => wanted,
    give(place) {
      asked.push(place);
      return give();
    },
    log() {},
  });
  places.start();
});

afterEach(() => {
  places.close();
  vi.useRealTimers();
});

async function told(): Promise<void> {
  places.mayTellMore();
  await vi.advanceTimersByTimeAsync(TELL_SETTLE_MS);
}

it("tells only the album's Admin, once for each connection, until the lists have the drive", async () => {
  wanted = [{ admin: ADA, ...PLACE }];
  connected = [
    { conn: 1, identity: ADA },
    { conn: 2, identity: "maya" },
  ];
  await told();
  await told();
  expect(sent).toEqual([{ conn: 1, message: MESSAGE }]);

  connected = [{ conn: 3, identity: ADA }];
  await told();
  expect(sent.map(({ conn }) => conn)).toEqual([1, 3]);

  wanted = [];
  connected = [{ conn: 4, identity: ADA }];
  await told();
  expect(sent).toHaveLength(2);
});

it("looks again at a place it could not give, also when that failed, and not once it is given", async () => {
  connected = [{ conn: 1, identity: PHONE }];
  give = () => Promise.resolve(false);
  places.hear(MESSAGE, { sender: PHONE });
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toEqual([{ phone: PHONE, ...PLACE }]);

  give = () => Promise.reject(new Error("no space left on device"));
  places.mayGive();
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toHaveLength(2);

  give = () => Promise.resolve(true);
  await vi.advanceTimersByTimeAsync(GIVE_AGAIN_MS);
  expect(asked).toHaveLength(3);
  places.mayGive();
  await vi.advanceTimersByTimeAsync(GIVE_AGAIN_MS * 2);
  expect(asked).toHaveLength(3);
});

it("forgets what a phone asked for once it is gone: it asks again when it is back", async () => {
  connected = [{ conn: 1, identity: PHONE }];
  give = () => Promise.resolve(false);
  places.hear(MESSAGE, { sender: PHONE });
  await vi.advanceTimersByTimeAsync(0);
  connected = [];
  await vi.advanceTimersByTimeAsync(GIVE_AGAIN_MS * 3);
  expect(asked).toHaveLength(1);
});

it("looks again at once when it follows the phone while it is busy", async () => {
  connected = [{ conn: 1, identity: PHONE }];
  let end: ((isGiven: boolean) => void) | undefined;
  give = () => new Promise((resolve) => (end = resolve));
  places.hear(MESSAGE, { sender: PHONE });
  places.mayGive();
  end?.(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(asked).toHaveLength(2);
});

it("one phone cannot make it look for places in more albums than a person has", async () => {
  connected = [
    { conn: 1, identity: PHONE },
    { conn: 2, identity: "maya" },
  ];
  give = () => Promise.resolve(false);
  for (let at = 0; at < 1_005; at += 1) {
    places.hear({ ...MESSAGE, album: `album-${at}` }, { sender: PHONE });
  }
  // It names another drive for one that waits, and somebody else asks too.
  places.hear({ ...MESSAGE, album: "album-0", drive: "other" }, { sender: PHONE });
  places.hear(MESSAGE, { sender: "maya" });
  await vi.advanceTimersByTimeAsync(GIVE_AGAIN_MS);
  asked = [];
  await vi.advanceTimersByTimeAsync(GIVE_AGAIN_MS);
  const theirs = asked.filter(({ phone }) => phone === PHONE);
  expect(theirs).toHaveLength(1_000);
  expect(theirs[0]?.drive).toBe("other");
  expect(asked.filter(({ phone }) => phone === "maya")).toHaveLength(1);
});
