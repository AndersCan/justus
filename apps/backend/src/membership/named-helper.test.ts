import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { type HelperChoice, NO_HELPER } from "./helper";
import { YES_KEPT_MS } from "./helping";
import type { AskText, LetterText } from "./letters";
import { createNamedHelper } from "./named-helper";
import type { Answer, Asker, FriendMessage } from "./records";
import type { RelayedAsk } from "./relayed-asks";

function key(seed: number): string {
  return seed.toString(16).padStart(64, "0");
}

const ANN = key(0xa1);
const MAC = key(0xf0);
const ZOE = key(0xd1);
const ZOES_DRIVE = key(0xd7);
const TRIP = { album: key(0xb1), code: key(0xc1) };
const YES: Answer = { code: TRIP.code, answer: "accepted", shareKey: key(0xb7) };
const NO: Answer = { code: TRIP.code, answer: "declined", askedAt: 5000 };

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

function askOf(change: Partial<AskText> = {}): RelayedAsk {
  const xwingKey = "1a".repeat(1216);
  const ask = { v: 1, from: ZOE, to: ANN, code: TRIP.code, askedAt: 5000, name: "Zoe" } as const;
  return { ask: { ...ask, outboxVersion: 1, xwingKey, sealedKey: "0f", ...change }, helper: MAC };
}

/** Ann's phone with Mac named, on ports that hold everything in memory. */
function annsPhone() {
  const sent: FriendMessage[] = [];
  /** The connection with Mac. */
  const line = { conn: 1 };
  const saves: HelperChoice[] = [];
  const relayed: RelayedAsk[] = [askOf()];
  const clock = { now: 9000 };
  const drives = new Set([ZOES_DRIVE]);
  const album = { listsVersion: 4 };
  const changed: (string | undefined)[] = [];
  /** Let in, with the keys for them written or not. */
  const letIn = new Set<string>();
  const blocked = new Set<string>();
  const disk = { isFull: false };
  const delivered: string[] = [];
  let signatures = 0;
  const named = createNamedHelper({
    ownIdentity: () => ANN,
    async sign() {
      signatures += 1;
      return [null, { publicKey: key(1), signature: signatures.toString(16).padStart(128, "0") }];
    },
    boxPublicKey: async () => [null, key(2)],
    async openSealed() {
      const opened = { v: 1, key: ZOES_DRIVE, identity: ZOE, invite: TRIP.code };
      return [null, Buffer.from(JSON.stringify(opened))];
    },
    connections: () => [{ ...line, identity: MAC }],
    provenIdentity: async () => MAC,
    send(_conn, message) {
      sent.push(message);
      return true;
    },
    kept: {
      load: () => saves.at(-1) ?? NO_HELPER,
      save(next) {
        if (disk.isFull) throw new Error("ENOSPC");
        saves.push(next);
      },
    },
    isBlocked: (identity) => blocked.has(identity),
    albums: () => [{ ...TRIP, folderId: "trip", isIn: true }],
    isAround: () => true,
    relayed: () => relayed,
    endRelayed(asks) {
      for (const over of asks) {
        const at = relayed.findIndex(({ ask }) => {
          return (
            ask.from === over.identity && ask.code === over.code && ask.askedAt === over.askedAt
          );
        });
        if (at >= 0) relayed.splice(at, 1);
      }
    },
    folderOf: (code) => (code === TRIP.code ? "trip" : undefined),
    hasPlace: ({ key: drive }) => drives.has(drive),
    isLetIn: ({ identity }) => letIn.has(identity),
    deliver: (identity) => void delivered.push(identity),
    helpEnds() {},
    helperChanged() {},
    versionsOf: () => ({ ...album }),
    summaryChanged: (folderId) => void changed.push(folderId),
    now: () => clock.now,
    log() {},
  });
  named.start();
  named.choose(MAC);
  const answer = (answers: Answer[]) => named.answer(ZOE, { answers, helperNotes: new Map() });
  const letters = () =>
    sent.flatMap((message) => {
      return message.kind === "letter" ? [JSON.parse(message.text) as LetterText] : [];
    });
  const helps = () => sent.flatMap((message) => (message.kind === "help" ? [message] : []));
  /** Mac's answer to the last `help`. */
  const macSays = (askers: Asker[]) => {
    named.heard(askers, { ...line, sender: MAC, helpId: helps().at(-1)?.id });
  };
  const state = {
    line,
    letIn,
    blocked,
    disk,
    saves,
    delivered,
    relayed,
    clock,
    drives,
    album,
    changed,
  };
  return { ...state, named, sent, answer, letters, helps, macSays };
}

function count(phone: ReturnType<typeof annsPhone>): number | undefined {
  return phone.named.summaryOf("trip")?.answersOnTheWay;
}

it("gives each new answer to the same ask a later time, also when the clock went back", async () => {
  const { named, clock, answer, letters } = annsPhone();
  await answer([YES]);
  clock.now = 3000;
  await answer([{ ...YES, shareKey: key(0xb8) }]);
  // The yes is taken back, and nothing of it is kept.
  named.tookBack({ folderId: "trip", identity: ZOE });
  await answer([NO]);
  expect(letters().map(({ answeredAt }) => answeredAt)).toEqual([9000, 9001, 9002]);
});

it("signs the same answer once", async () => {
  const { clock, answer, letters } = annsPhone();
  await answer([YES]);
  clock.now = 10_000;
  await answer([YES]);
  expect(letters()).toHaveLength(1);
});

it("signs nothing for an ask that waits, one made after the No, and one with another drive", async () => {
  const { named, relayed, drives, answer, letters } = annsPhone();
  await answer([]);
  await answer([{ ...NO, askedAt: 4999 }]);
  drives.clear();
  await answer([YES]);
  expect(letters()).toEqual([]);
  expect(named.summaryOf("trip")).toMatchObject({ answersOnTheWay: 0 });
  drives.add(ZOES_DRIVE);
  relayed[0] = askOf({ sealedKey: undefined });
  await answer([YES]);
  expect(letters()).toEqual([]);
});

it("counts a yes whose keys are not written yet, and tries it again until it is signed", async () => {
  const phone = annsPhone();
  const { named, letIn, delivered, answer, letters } = phone;
  letIn.add(ZOE);
  named.answered({ folderId: "trip", identity: ZOE, answer: "accepted" });
  await answer([]);
  expect(count(phone)).toBe(1);
  expect(letters()).toEqual([]);
  delivered.length = 0;
  await vi.advanceTimersByTimeAsync(30_000);
  expect(delivered).toEqual([ZOE]);
  await answer([]);
  await vi.advanceTimersByTimeAsync(30_000);
  expect(delivered).toEqual([ZOE, ZOE]);
  await answer([YES]);
  expect(letters()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(delivered).toEqual([ZOE, ZOE]);
});

it("tells the helper what it need not keep: an ask with another code inside the seal", async () => {
  const { relayed, helps, answer } = annsPhone();
  relayed[0] = askOf({ code: key(0xc2), askedAt: 6000 });
  await answer([]);
  expect(helps().flatMap(({ over = [] }) => over)).toEqual([
    { code: key(0xc2), identity: ZOE, askedAt: 6000 },
  ]);
});

it("signs that a link is off, which makes way on the helper like a No", async () => {
  const phone = annsPhone();
  const { answer, letters, helps } = phone;
  await answer([{ code: TRIP.code, answer: "linkOff", askedAt: 5000 }]);
  expect(letters()).toMatchObject([{ to: ZOE, askedAt: 5000, answer: { answer: "linkOff" } }]);
  // Nobody was answered: the Admin need not wait for the helper.
  expect(count(phone)).toBe(0);
  expect(helps().flatMap(({ over = [] }) => over)).toEqual([]);
});

it("tells the helper its albums until it answers, less often each time, and again when they changed", async () => {
  const { named, sent, helps, macSays } = annsPhone();
  await vi.advanceTimersByTimeAsync(1_500);
  named.albumsMayHaveChanged();
  await vi.advanceTimersByTimeAsync(400);
  expect(helps()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(helps()).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(helps()).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(helps().length).toBeGreaterThan(10);
  expect(helps().length).toBeLessThan(18);
  expect(named.summaryOf("trip")).toMatchObject({ state: "waiting" });
  macSays([]);
  expect(named.summaryOf("trip")).toMatchObject({ state: "ready" });
  const { length } = helps();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(helps()).toHaveLength(length);
  named.choose(undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(sent.at(-1)).toMatchObject({ kind: "help", albums: [] });
});

it("says everything again on a new connection when the one before closed with it under way", async () => {
  const { named, line, helps, answer, letters, macSays } = annsPhone();
  await answer([YES]);
  await vi.advanceTimersByTimeAsync(500);
  expect([helps().length, letters().length]).toEqual([1, 1]);
  // Mac got neither, or its answer was lost.
  named.forget(line.conn);
  line.conn = 2;
  named.meet(MAC);
  await vi.advanceTimersByTimeAsync(500);
  expect(helps()).toHaveLength(2);
  macSays([{ code: TRIP.code, identity: ZOE }]);
  expect(letters()).toHaveLength(2);
  expect(letters()[1]).toEqual(letters()[0]);
});

it("tells the helper at once when it shows that it has the album", async () => {
  const { named, helps } = annsPhone();
  await vi.advanceTimersByTimeAsync(100_000);
  const { length } = helps();
  named.cameIn({ folderId: "trip", identity: MAC });
  await vi.advanceTimersByTimeAsync(1_000);
  expect(helps()).toHaveLength(length + 1);
});

it("takes word of askers that was under way already for no answer to what it told", async () => {
  const { named, helps, macSays } = annsPhone();
  await vi.advanceTimersByTimeAsync(1_000);
  const { id = 0 } = helps().at(-1) ?? {};
  for (const helpId of [undefined, id - 1, id + 1]) {
    named.heard([], { conn: 1, sender: MAC, helpId });
    expect(named.summaryOf("trip")).toMatchObject({ state: "waiting" });
  }
  named.heard([], { conn: 2, sender: MAC, helpId: id });
  expect(named.summaryOf("trip")).toMatchObject({ state: "waiting" });
  named.heard([], { conn: 1, sender: MAC, helpId: id });
  expect(named.summaryOf("trip")).toMatchObject({ state: "ready" });
  // The same for the word that the help is over.
  named.choose(undefined);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(helps().at(-1)).toMatchObject({ albums: [] });
  named.heard([], { conn: 1, sender: MAC, helpId: id });
  const { length } = helps();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(helps().length).toBeGreaterThan(length);
  macSays([]);
  const { length: last } = helps();
  await vi.advanceTimersByTimeAsync(600_000);
  expect(helps()).toHaveLength(last);
});

it("keeps an ask and its answer when the helper wrote its list before it had the ask", async () => {
  const phone = annsPhone();
  const { named, relayed, helps, answer, macSays } = phone;
  const [ask = askOf()] = relayed.splice(0);
  await vi.advanceTimersByTimeAsync(1_000);
  const { length } = helps();
  expect(length).toBeGreaterThan(0);
  relayed.push(ask);
  await answer([YES]);
  const about = { code: TRIP.code, identity: ZOE };
  const others = { conn: 2, sender: MAC, helpId: undefined };
  const later = { ...others, conn: 1 };
  // The answer to a `help` from before this phone had the ask, and a list that was under way.
  const { id: helpId } = helps().at(-1) ?? {};
  expect(named.heard([], { ...later, helpId })).toEqual([about]);
  expect(named.heard([], others)).toEqual([about]);
  expect(count(phone)).toBe(1);
  // Only the connection that named the ask tells that it is over.
  expect(named.heard([about], later)).toEqual([]);
  expect(named.heard([], others)).toEqual([about]);
  expect(count(phone)).toBe(1);
  expect(named.heard([], later)).toEqual([]);
  expect(count(phone)).toBe(0);
  // Or the answer to a `help` sent since.
  await answer([{ ...YES, shareKey: key(0xb8) }]);
  expect(count(phone)).toBe(1);
  named.forget(1);
  named.meet(MAC);
  await vi.advanceTimersByTimeAsync(1_000);
  macSays([]);
  expect(count(phone)).toBe(0);
});

it("sends no help once it is closed", async () => {
  const { named, drives, helps, answer } = annsPhone();
  await answer([YES]);
  drives.clear();
  named.cameIn({ folderId: "trip", identity: ZOE });
  const { length } = helps();
  const isTold = answer([YES]);
  named.close();
  await isTold;
  expect(helps()).toHaveLength(length);
  expect(vi.getTimerCount()).toBe(0);
});

it("owes nothing to who came in another way, and the helper need not keep their ask", async () => {
  const phone = annsPhone();
  const { named, answer, helps, letters, relayed } = phone;
  await answer([YES]);
  expect(count(phone)).toBe(1);
  named.cameIn({ folderId: "trip", identity: ZOE });
  expect(count(phone)).toBe(0);
  await answer([YES]);
  expect(count(phone)).toBe(0);
  expect(helps().at(-1)).toMatchObject({
    over: [{ code: TRIP.code, identity: ZOE, askedAt: 5000 }],
  });
  // One they make later, as after a Remove, is a new one.
  relayed[0] = askOf({ askedAt: 6000 });
  await answer([YES]);
  expect(letters()).toHaveLength(2);
  expect(count(phone)).toBe(1);
});

it("shows an answer as on its way again once this phone added something the helper lacks", async () => {
  const { named, sent, album, changed, answer, macSays } = annsPhone();
  await answer([YES]);
  const kept = sent.flatMap((each) => (each.kind === "letter" ? [each.signature] : []))[0];
  const word = { code: TRIP.code, identity: ZOE, kept, listsVersion: 4 };
  macSays([word]);
  expect(named.summaryOf("trip")).toMatchObject({ answersOnTheWay: 0 });
  changed.length = 0;
  named.versionsMayHaveChanged();
  expect(changed).toEqual([]);
  album.listsVersion = 5;
  named.versionsMayHaveChanged();
  expect(named.summaryOf("trip")).toMatchObject({ answersOnTheWay: 1 });
  macSays([{ ...word, listsVersion: 5 }]);
  expect(named.summaryOf("trip")).toMatchObject({ answersOnTheWay: 0 });
  expect(changed).toEqual(["trip", "trip"]);
});

it("counts and sends a yes until 2 days after it was signed, also when the helper never got it", async () => {
  const phone = annsPhone();
  const { named, clock, relayed, changed, answer, letters, macSays } = phone;
  await answer([YES]);
  await vi.advanceTimersByTimeAsync(1_000);
  macSays([{ code: TRIP.code, identity: ZOE }]);
  clock.now += YES_KEPT_MS - 1;
  await vi.advanceTimersByTimeAsync(YES_KEPT_MS - 1);
  expect(count(phone)).toBe(1);
  changed.length = 0;
  clock.now += 1;
  await vi.advanceTimersByTimeAsync(1);
  expect(count(phone)).toBe(0);
  expect(changed).toEqual(["trip"]);
  expect(relayed).toEqual([]);
  // The helper still has it, or meets this phone once more.
  named.forget(1);
  macSays([{ code: TRIP.code, identity: ZOE }]);
  await answer([YES]);
  expect(letters()).toHaveLength(1);
  expect(count(phone)).toBe(0);
});

it.each<[string, (phone: ReturnType<typeof annsPhone>) => unknown]>([
  ["looks at the asks of somebody", ({ answer }) => answer([YES])],
  ["hears a list of the helper", ({ macSays }) => macSays([{ code: TRIP.code, identity: ZOE }])],
  [
    "meets the helper",
    ({ named }) => {
      named.meet(MAC);
      return vi.advanceTimersByTimeAsync(1_000);
    },
  ],
])(
  "ends an old yes when it %s after it slept, and signs a new one for the ask brought again",
  async (_what, wake) => {
    const phone = annsPhone();
    const { named, clock, relayed, answer, letters } = phone;
    await answer([YES]);
    clock.now += YES_KEPT_MS;
    await wake(phone);
    expect(count(phone)).toBe(0);
    expect(relayed).toEqual([]);
    relayed.push(askOf());
    await answer([YES]);
    expect(letters().map(({ answeredAt }) => answeredAt)).toEqual([9000, 9000 + YES_KEPT_MS]);
    expect(count(phone)).toBe(1);
    named.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("signs no yes for somebody the Admin blocked, and counts none", async () => {
  const phone = annsPhone();
  const { named, blocked, letIn, relayed, sent, answer, letters, macSays } = phone;
  await answer([YES]);
  expect(count(phone)).toBe(1);
  blocked.add(ZOE);
  letIn.add(ZOE);
  macSays([{ code: TRIP.code, identity: ZOE }]);
  expect(count(phone)).toBe(0);
  relayed.push(askOf());
  const { length } = sent;
  for (const answers of [[YES], [], [{ ...YES, shareKey: key(0xb8) }]]) {
    await answer(answers);
    macSays([{ code: TRIP.code, identity: ZOE }]);
  }
  await vi.advanceTimersByTimeAsync(120_000);
  expect(letters()).toHaveLength(1);
  expect(sent.slice(length).filter(({ kind }) => kind === "letter")).toEqual([]);
  expect(count(phone)).toBe(0);
  blocked.clear();
  await answer([YES]);
  expect(letters()).toHaveLength(2);
  named.close();
});

it.each<[string, (phone: ReturnType<typeof annsPhone>) => void]>([
  ["was taken back", ({ named }) => named.tookBack({ folderId: "trip", identity: ZOE })],
  ["is 2 days old", ({ clock }) => (clock.now += YES_KEPT_MS)],
])("sends and counts no yes that %s while the disk is full", async (_what, end) => {
  const phone = annsPhone();
  const { named, disk, saves, answer, letters, macSays } = phone;
  await answer([YES]);
  disk.isFull = true;
  end(phone);
  // A new connection: nothing was sent there yet.
  named.forget(1);
  macSays([{ code: TRIP.code, identity: ZOE }]);
  expect(letters()).toHaveLength(1);
  expect(count(phone)).toBe(0);
  disk.isFull = false;
  macSays([{ code: TRIP.code, identity: ZOE }]);
  expect(saves.at(-1)?.answers).toEqual([]);
});

it("ends a held yes when its person is blocked, before the block is lifted", async () => {
  const phone = annsPhone();
  const { named, blocked, relayed, answer, saves } = phone;
  await answer([YES]);
  expect(saves.at(-1)?.answers).toHaveLength(1);
  blocked.add(ZOE);
  await named.dropBlockedYeses();
  blocked.delete(ZOE);
  expect(saves.at(-1)?.answers).toEqual([]);
  expect(relayed.filter(({ ask }) => ask.from === ZOE)).toEqual([]);
  named.close();
});
