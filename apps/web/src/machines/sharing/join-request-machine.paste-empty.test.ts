import { VirtualClock } from "@mantaq/core";
import { describe, expect, test } from "vite-plus/test";
import { buildInviteLink as writeInviteLink } from "../../utils/invite-link";
import type { JoinInvite } from "../../utils/invite-link";
import { joinRequestMachine } from "./join-request-machine";

const INVITE: JoinInvite = { code: "a".repeat(64), owner: "b".repeat(64) };
const LINK = writeInviteLink({ ...INVITE, album: "Holiday", ownerName: "Mallory" });

function setup(options: Parameters<typeof joinRequestMachine.create>[0] = {} as never) {
  const actor = joinRequestMachine.create({ clock: VirtualClock(), ...options } as never);
  const send = async (type: string, payload?: unknown) => {
    actor.send({ type, payload } as never);
    await actor.settled();
  };
  return { actor, send };
}

describe("pasteFoundNothing in the already-in-album state", () => {
  test("shows how to copy the link, as a blank Ask to join does there", async () => {
    const s = setup({ known: { kind: "own", folderId: "f1" } } as never);
    await s.send("openLink", { text: LINK });
    expect(s.actor.state.name).toBe("alreadyInAlbum");
    await s.send("pasteFoundNothing");
    expect(s.actor.state.name).toBe("showingHowToCopy");
  });
});
