/**
 * What a phone does with messages from a connection that has only said who it
 * is. The proof is the claimed identity drive's `/device.json` naming the
 * connection's own key.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";
import { wireTextOf } from "../src/albums/keep-notes.ts";
import { makeNote } from "../src/albums/membership-note.ts";
import type { ChannelMessage } from "../src/membership/records.ts";
import { type AdminWord, writeAdminDrive } from "../src/new-phone/admin-drive.ts";
import { writeNewPhone } from "../src/new-phone/new-phone-texts.ts";
import type { OpenResult } from "../src/ports/drive-store.ts";
import { fakeStoreDeps } from "./fakes/fake-store-deps.ts";
import { createFakeHub } from "./fakes/fake-world.ts";
import { albumOf, closeDevices, identityOf, letIn, start } from "./fakes/lost-phone.ts";
import {
  benAsksAda,
  CODE,
  connectAs,
  DECLINED,
  NEXT_LOOK_MS,
  person,
  sleep,
  until,
} from "./fakes/unproven-phone.ts";

const SHARE_KEY = "e".repeat(64);
const OTHER = "a".repeat(64);
/** Longer than all looks at the proof together. */
const ALL_LOOKS_MS = 10_000;

afterEach(closeDevices);

function valueOf<T>([error, value]: OpenResult<T>): T {
  if (error) throw error;
  return value;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

const ANSWERS = [
  { name: "declined", answer: DECLINED },
  { name: "accepted", answer: { code: CODE, answer: "accepted", shareKey: SHARE_KEY } },
] as const satisfies { name: string; answer: ChannelMessage }[];

describe("an answer sent before the proof", () => {
  for (const { name, answer } of ANSWERS) {
    it(`${name}: waits for the proof, then counts once, also when it was said twice`, async () => {
      const s = await benAsksAda();
      const phone = await s.connects(s.ada.identity);
      phone.say(answer);
      phone.say(answer);
      await sleep(NEXT_LOOK_MS);
      expect([s.status(), s.told(name)]).toEqual(["waiting", 0]);
      await s.ada.names(phone.peerKey);
      await until(() => s.told(name) > 0, { what: `the ask to be ${name}` });
      await sleep(NEXT_LOOK_MS);
      expect(s.told(name)).toBe(1);
      await s.ben.close();
    }, 30_000);

    it(`${name}: is dropped when no proof comes in time`, async () => {
      const s = await benAsksAda();
      const phone = await s.connects(s.ada.identity);
      phone.say(answer);
      await sleep(ALL_LOOKS_MS);
      await s.ada.names(phone.peerKey);
      await sleep(NEXT_LOOK_MS);
      expect(s.status()).toBe("waiting");
      await s.ben.close();
    }, 30_000);

    it(`${name}: is dropped when the drive names another connection`, async () => {
      const s = await benAsksAda();
      const phone = await s.connects(s.ada.identity);
      await s.ada.names("9".repeat(64));
      phone.say(answer);
      await sleep(ALL_LOOKS_MS);
      expect(s.status()).toBe("waiting");
      await s.ben.close();
    }, 30_000);

    it(`${name}: is dropped when the connection closes before the proof`, async () => {
      const s = await benAsksAda();
      const phone = await s.connects(s.ada.identity);
      phone.say(answer);
      await sleep(100);
      await phone.close();
      await s.ada.names(phone.peerKey);
      await sleep(NEXT_LOOK_MS);
      expect(s.status()).toBe("waiting");
      await s.ben.close();
    }, 30_000);

    it(`${name}: a proof for another person does not count as the Admin`, async () => {
      const s = await benAsksAda();
      const mallory = await person(s.hub);
      const phone = await s.connects(mallory.identity);
      await mallory.names(phone.peerKey);
      phone.say(answer);
      await until(() => s.logged("answer.ignored") > 0, { what: "the answer to be ignored" });
      expect(s.status()).toBe("waiting");
      await s.ben.close();
    }, 30_000);
  }
});

describe("other messages sent before the proof", () => {
  it("of invites, friends, helpers, computers and new phones wait for it", async () => {
    const s = await benAsksAda();
    const phone = await s.connects(s.ada.identity);
    const [fresh, mac] = [await person(s.hub), await person(s.hub)];
    const codes = await s.ben.computers();
    codes.showCode();
    const secret = codes.read().code?.secret ?? "";
    const signed = { text: "{}", publicKey: OTHER, signature: "b".repeat(128) };
    const named = {
      v: 1 as const,
      old: s.ada.identity,
      phone: fresh.identity,
      computer: mac.identity,
      counter: 1,
    };
    const word = valueOf<AdminWord>(
      await writeAdminDrive(s.ada.sign, {
        v: 1,
        album: OTHER,
        old: mac.identity,
        from: OTHER,
        phone: s.ada.identity,
        drive: SHARE_KEY,
      }),
    );
    const messages: ChannelMessage[] = [
      { kind: "offer", code: OTHER, albumName: "Trip", ownerName: "Ada" },
      { kind: "copyDeleted", album: OTHER },
      { kind: "friendAccept", topic: OTHER, proof: OTHER, name: "Ada" },
      { kind: "letter", ...signed },
      { kind: "devices", person: OTHER, lists: [], words: [] },
      {
        kind: "computerClaim",
        topic: sha256(`justus-computer/v1:${secret}`),
        proof: sha256(`justus-computer-proof/v1:${secret}:${s.ada.identity}:${s.identity}`),
        name: "Ada",
      },
      {
        kind: "newPhone",
        byComputer: valueOf(await writeNewPhone(mac.sign, named)),
        byPhone: valueOf(await writeNewPhone(fresh.sign, named)),
        answers: [],
      },
      { kind: "adminDrive", ...word.signed },
    ];
    const heard = () => ({
      offer: phone.heard("offerSeen"),
      copyDeleted: phone.heard("copyDeletedSeen"),
      friendAccept: s.logged("friendLink.ignored"),
      letter: s.logged("helper.letterIgnored"),
      devices: s.logged("devices.early"),
      computerClaim: phone.heard("computerIsYours"),
      newPhone: Number(s.checked.has(mac.identity)),
      adminDrive: Number(s.checked.has(s.ada.identity)),
    });
    for (const message of messages) phone.say(message);
    await sleep(NEXT_LOOK_MS);
    expect(new Set(Object.values(heard()))).toEqual(new Set([0]));
    await s.ada.names(phone.peerKey);
    await expect.poll(heard, { timeout: 10_000 }).toEqual({
      offer: 1,
      copyDeleted: 1,
      friendAccept: 1,
      letter: 1,
      devices: 1,
      computerClaim: 1,
      newPhone: 1,
      adminDrive: 1,
    });
    await s.ben.close();
  }, 30_000);

  /** Ben is a Collaborator in Ada's album, and another connection says it is Ada's. */
  async function benInAlbum() {
    const hub = createFakeHub();
    const ada = await start(fakeStoreDeps({ hub, deviceName: "Ada" }));
    await ada.store.createFolder("Trip");
    const ben = await letIn(ada, { hub, name: "Ben" });
    const to = { deps: ben.deps, identity: identityOf(ben) };
    const phone = await connectAs({ hub, claims: identityOf(ada), to });
    return {
      ada,
      ben,
      phone,
      saved: () => {
        const file = join(ben.deps.storageDir, "justus.json");
        return JSON.parse(ben.deps.fs.readFileSync(file, "utf8"));
      },
      proves: async () => {
        const drive = await ada.deps.drives.openOwn();
        const device = JSON.stringify({ name: "Ada", swarmKey: phone.peerKey });
        await drive.put("/device.json", Buffer.from(device));
      },
    };
  }

  it("a move to another role waits for it", async () => {
    const { ada, phone, saved, proves } = await benInAlbum();
    const move = { from: [albumOf(ada).shareKey], role: "reader" as const };
    phone.say({ kind: "offer", code: OTHER, albumName: "Trip", ownerName: "Ada", move });
    const follows = () => saved().asks.filter((ask: { code: string }) => ask.code === OTHER).length;
    await sleep(NEXT_LOOK_MS);
    expect([follows(), saved().folders[0].role]).toEqual([0, "member"]);
    await proves();
    await until(() => follows() === 1, { what: "Ben to follow the move" });
  }, 60_000);

  it("a membership note waits for it", async () => {
    const { ada, ben, phone, saved, proves } = await benInAlbum();
    const { discoveryKeyOf } = ada.deps.drives;
    const album = albumOf(ada).shareKey;
    const claim = { album, identity: identityOf(ben), state: "out" as const, counter: 9, at: 1 };
    const sign = (bytes: Uint8Array) => ada.deps.drives.signAsIdentity(bytes);
    const note = valueOf(await makeNote(claim, { sign }));
    phone.say({ kind: "membershipNote", note: wireTextOf(note, discoveryKeyOf) });
    const state = () => saved().folders[0]?.notes?.[identityOf(ben)]?.state;
    await sleep(NEXT_LOOK_MS);
    expect(state()).toBe("in");
    await proves();
    await until(() => state() !== "in", { what: "Ben to be out" });
  }, 60_000);
});
