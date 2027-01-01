/**
 * The commands of `justus` in a terminal. The program itself only passes the words on and prints what comes
 * back (apps/desktop/src/command.zig), so all it can say is decided here.
 */
import { cleanPeerText, type ComputerActivity, type ComputersSummary } from "@justus/core";
import type { ReadActivity } from "../activity/read-activity";
import type { ComputerCodes } from "../devices/computer-code";
import { activityFacts, activityLines } from "./activity-texts";
import { albumLines, dayOf, statusLines, totalsOf } from "./command-texts";
import { pair } from "./pair";
import type { SavedAlbums } from "./saved-albums";

/** As the program returns it: 0 went well, 1 did not, 2 was asked for in a way it does not know. */
export type ExitCode = 0 | 1 | 2;

const LONGEST_NAME = 80;
const LONGEST_PATH = 1_000;

export interface CommandPorts {
  version: string;
  hasWindow: boolean;
  /** Where everything is saved. */
  folder: string;
  computers(): Promise<Pick<ComputerCodes, "read" | "showCode" | "hideCode">>;
  savedAlbums(): Promise<SavedAlbums>;
  /** The identity key of this computer; undefined until the store has read it. */
  ownIdentity(): string | undefined;
  /** The six words of a phone or computer, worked out from its identity. */
  idOf(identity: string): string;
  /** What this computer did for its person; undefined when it is nobody's. */
  activity: ReadActivity;
  freeBytes(): number | undefined;
  /** Calls when the code or the owner of this computer may have changed, until the answer is called. */
  onComputersChanged(listener: () => void): () => void;
  /** Justus is stopping: the next one can have the folder soon. */
  isClosing(): boolean;
  /** Ends this backend, so that one with a window can open the same folder. */
  giveWay(): void;
}

export interface CommandClient {
  say(line: string): void;
  /** Calls once when nobody waits for the answer any more, at once when that is so already. */
  onGone(listener: () => void): void;
}

export interface CommandRequest {
  args: readonly string[];
  /** How the person typed the program: it is seldom a word their terminal knows by itself. */
  program: string;
  client: CommandClient;
  /** Somebody reads the answer in a terminal, rather than a program or a file. */
  isTerminal: boolean;
}

export interface CommandCall {
  client: CommandClient;
  isJson: boolean;
  isTerminal: boolean;
  /** To name another command. */
  program: string;
}

/** Names come from phones: nothing in them may steer the terminal. */
function cleanSummary(summary: ComputersSummary): ComputersSummary {
  const { owner } = summary;
  if (owner === undefined) return summary;
  return { ...summary, owner: { ...owner, name: cleanPeerText(owner.name, LONGEST_NAME) } };
}

function cleanSaved(saved: SavedAlbums): SavedAlbums {
  const albums = saved.albums.map((album) => {
    return { ...album, name: cleanPeerText(album.name, LONGEST_NAME) };
  });
  return { ...saved, albums };
}

function cleanName(name: string): string {
  return cleanPeerText(name, LONGEST_NAME);
}

function cleanActivity(activity: ComputerActivity): ComputerActivity {
  const { sent, latest } = activity;
  return {
    ...activity,
    sent: { ...sent, people: sent.people.map(cleanName) },
    latest: latest.map((done) => {
      const album = done.album === undefined ? {} : { album: cleanName(done.album) };
      if (done.kind === "saved" || done.person === undefined) return { ...done, ...album };
      return { ...done, ...album, person: cleanName(done.person) };
    }),
  };
}

function sayAll(lines: readonly string[], call: CommandCall): void {
  for (const line of lines) call.client.say(line);
}

export type RunCommand = (request: CommandRequest) => Promise<ExitCode>;

export function createCommands(ports: CommandPorts): RunCommand {
  async function readSummary(): Promise<ComputersSummary> {
    const computers = await ports.computers();
    return cleanSummary(computers.read());
  }

  /** While a computer that is nobody's any more waits to start over, it is its own owner: no phone has that ID. */
  function ownerIdIn(summary: ComputersSummary): string | undefined {
    const { owner } = summary;
    const isTheirs = owner !== undefined && owner.identity !== ports.ownIdentity();
    return isTheirs ? ports.idOf(owner.identity) : undefined;
  }

  async function status(call: CommandCall): Promise<ExitCode> {
    const summary = await readSummary();
    const saved = cleanSaved(await ports.savedAlbums());
    const did = await ports.activity();
    const activity = did && cleanActivity(did);
    const { version, hasWindow } = ports;
    // Read after `readSummary`, which has waited for the store to know its identity.
    const ownIdentity = ports.ownIdentity();
    const ids = {
      id: ownIdentity === undefined ? undefined : ports.idOf(ownIdentity),
      ownerId: ownerIdIn(summary),
    };
    if (!call.isJson) {
      const facts = { version, hasWindow, summary, saved, program: call.program, ...ids };
      sayAll(statusLines(facts), call);
      const owner = summary.owner?.name ?? "";
      if (activity) sayAll(activityLines(activity, { owner, now: Date.now() }), call);
      return 0;
    }
    const { owner, deletedPhotos = 0 } = summary;
    const totals = totalsOf(saved.albums);
    // `owner` is left out while no phone has added this computer.
    const facts = {
      running: true,
      window: hasWindow,
      version,
      id: ids.id,
      owner: owner && {
        name: owner.name,
        id: ids.ownerId,
        connected: saved.isPersonConnected,
        removed: owner.isShutOut,
        startsOver: owner.willStartOver === true,
      },
      albums: saved.albums.length,
      photos: totals.photos,
      photosLeft: totals.left,
      albumsLeft: totals.unread,
      originalsNotKept: totals.notKept,
      deletedPhotos,
      full: totals.isFull,
      freeBytes: ports.freeBytes(),
      // Left out as `owner` is, and once they removed it.
      activity: activity && activityFacts(activity),
    };
    call.client.say(JSON.stringify(facts));
    return 0;
  }

  async function albums(call: CommandCall): Promise<ExitCode> {
    const saved = cleanSaved(await ports.savedAlbums());
    if (!call.isJson) {
      const { owner } = await readSummary();
      sayAll(albumLines(saved.albums, { isShutOut: owner?.isShutOut === true }), call);
      return 0;
    }
    const facts = saved.albums.map(({ id, name, photos, left, notKept, endsAt }) => ({
      id,
      name,
      photos,
      // Left out while it is not known, and for an album that is this computer's own.
      photosLeft: left === "unread" ? undefined : left,
      originalsNotKept: notKept,
      keptUntil: endsAt === undefined ? undefined : dayOf(endsAt),
    }));
    call.client.say(JSON.stringify(facts));
    return 0;
  }

  const forPeople = new Map([
    ["status", status],
    ["albums", albums],
    ["pair", (call: CommandCall) => pair(call, { ...ports, readSummary, ownerIdIn })],
  ]);

  /** Between two starts of Justus on the same folder. A person never types these. */
  function answerHost(name: string): ExitCode | undefined {
    if (name !== "has-window" && name !== "give-way") return undefined;
    if (ports.isClosing()) return 2;
    if (name === "has-window") return ports.hasWindow ? 0 : 1;
    if (ports.hasWindow) return 1;
    ports.giveWay();
    return 0;
  }

  return async function runCommand(request) {
    const { args, client, isTerminal } = request;
    const [name = "", ...options] = args;
    const hostAnswer = answerHost(name);
    if (hostAnswer !== undefined) return hostAnswer;
    const program = cleanPeerText(request.program, LONGEST_PATH);
    const command = forPeople.get(name);
    const unknown = command ? options.find((option) => option !== "--json") : name;
    if (command === undefined || unknown !== undefined) {
      const typed = cleanPeerText(unknown ?? "", LONGEST_NAME);
      client.say(`There is no "${typed}". See all commands: ${program} help`);
      return 2;
    }
    const isJson = options.includes("--json");
    return command({ client, isJson, isTerminal, program });
  };
}
