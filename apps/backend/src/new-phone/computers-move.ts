/**
 * The person's computers go over to their new phone: it signs a list of its own with them on it, and each
 * gives it a word then. Nothing brings them back after a no: nobody listens to a refused phone's list, so
 * they are the old phone's again. Decision in docs/adr/0011-a-lost-phone.md, rule 7.
 */
import type { DeviceMessages } from "../devices/device-messages";
import type { ListedComputer } from "../devices/device-texts";
import { listWith, relationTo } from "../devices/known-devices";
import type { P2pLog } from "../p2p-log";

export interface ComputersMovePorts {
  ownIdentity(): string;
  devices: Pick<DeviceMessages, "known" | "signList" | "whose">;
  /** New phone: the phone whose place it took, once it did. */
  replaced(): string | undefined;
  /** Whose list of computers counts for that phone. */
  listedBy(phone: string): string;
  /** The phone that speaks for the person now. */
  phoneNow(person: string): string;
  /** Computer: gives that phone its word. */
  giveWord(person: string): Promise<void>;
  log: P2pLog;
}

export interface ComputersMove {
  /** Who stands for whom, or somebody's computers changed. Never throws. */
  mayMove(): void;
}

export function createComputersMove(ports: ComputersMovePorts): ComputersMove {
  const { devices } = ports;
  let isMoving = false;
  let isAsked = false;

  /** New phone: the computers of the lost one that are not on its own list yet. */
  function computersToTake(old: string): ListedComputer[] {
    const known = devices.known();
    const { lists = [], shutOut = [] } = known[ports.ownIdentity()] ?? {};
    const listed = lists.flatMap(({ said }) => said.computers.map(({ identity }) => identity));
    const settled = new Set([...listed, ...shutOut]);
    const person = ports.listedBy(old);
    const theirs = (known[person]?.lists ?? []).flatMap(({ said }) => said.computers);
    return theirs.filter(({ identity }) => {
      return !settled.has(identity) && relationTo(known, { person, identity }) === "computer";
    });
  }

  async function takeComputers(): Promise<void> {
    const old = ports.replaced();
    if (old === undefined) return;
    const person = ports.ownIdentity();
    for (const computer of computersToTake(old)) {
      const options = { isWanted: () => ports.replaced() === old };
      await devices.signList(() => listWith(devices.known(), { person, computer }), options);
    }
  }

  /** Computer: only once the phone lists it. Before, it would be nobody's. */
  async function followPhone(): Promise<void> {
    const own = ports.ownIdentity();
    const { person, isShutOut } = devices.whose(own);
    if (person === own || isShutOut) return;
    const phone = ports.phoneNow(person);
    if (phone === person) return;
    const lists = devices.known()[phone]?.lists ?? [];
    const isListed = lists.every(({ said }) => {
      return said.computers.some(({ identity }) => identity === own);
    });
    if (lists.length > 0 && isListed) await ports.giveWord(phone);
  }

  async function move(): Promise<void> {
    await takeComputers();
    await followPhone();
  }

  function mayMove(): void {
    if (isMoving) {
      isAsked = true;
      return;
    }
    isMoving = true;
    void move()
      .catch((error: unknown) => {
        ports.log("error", { where: "newPhone.computers", err: String(error) });
      })
      .then(() => {
        isMoving = false;
        if (!isAsked) return;
        isAsked = false;
        mayMove();
      });
  }

  return { mayMove };
}
