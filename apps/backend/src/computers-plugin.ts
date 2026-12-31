import { type CoreError, definePlugin, type Either, err, ok } from "@ekrooh/bare/core";
import { ComputerError, computerSpecs, type ComputersSummary } from "@justus/core";
import type { ReadActivity } from "./activity/read-activity";
import type { ComputerCodes, ComputerRefusal } from "./devices/computer-code";
import { MAX_COMPUTER_NAME } from "./devices/device-texts";
import type { PhotoStore } from "./photo-store";
import { cutName } from "./cut-name";
import { isHexKey, peerName } from "./membership/records";

export interface ComputersPluginOptions {
  computers: () => Promise<ComputerCodes>;
  activity: ReadActivity;
  deletedPhotos: PhotoStore["deletedPhotos"];
  saveDeleted: PhotoStore["saveDeleted"];
}

const REFUSED: Record<ComputerRefusal, { code: string; message: string }> = {
  owned: { code: ComputerError.IS_OWNED, message: "this device belongs to somebody" },
  notOwned: { code: ComputerError.NOT_OWNED, message: "this device is nobody's" },
  notFound: { code: ComputerError.NOT_FOUND, message: "not one of this person's computers" },
  notSaved: { code: ComputerError.WRITE_FAILED, message: "could not save the computers" },
};

function nameOf(name: unknown): string {
  return cutName(peerName(name, "Computer"), { max: MAX_COMPUTER_NAME });
}

/** The `justus.computers` plugin: this person's own computers, and the code that adds one. */
export function createComputersPlugin(deps: ComputersPluginOptions) {
  async function answer(
    refusal: ComputerRefusal | undefined,
  ): Promise<Either<CoreError, ComputersSummary>> {
    if (refusal === undefined) return [null, (await deps.computers()).read()];
    const { code, message } = REFUSED[refusal];
    return err(code, message);
  }

  return definePlugin("justus.computers", computerSpecs, {
    capabilities: ["computers"],
    invoke: {
      read: async () => answer(undefined),
      showCode: async () => answer((await deps.computers()).showCode()),
      hideCode: async () => {
        (await deps.computers()).hideCode();
        return answer(undefined);
      },
      add: async (args) => {
        const { secret, computer } = args;
        if (!isHexKey(secret) || !isHexKey(computer)) {
          return err(ComputerError.INVALID_CODE, "not the code of a computer");
        }
        const code = {
          secret: secret.toLowerCase(),
          computer: computer.toLowerCase(),
          name: nameOf(args.name),
        };
        return answer((await deps.computers()).add(code));
      },
      stopAdding: async () => {
        (await deps.computers()).stopAdding();
        return answer(undefined);
      },
      rename: async (args) => {
        const identity = args.identity.toLowerCase();
        const computers = await deps.computers();
        return answer(await computers.rename({ identity, name: nameOf(args.name) }));
      },
      shutOut: async (args) => {
        const identity = args.identity.toLowerCase();
        return answer(await (await deps.computers()).shutOut({ identity }));
      },
      startOver: async ({ isWanted }) => {
        return answer((await deps.computers()).startOver({ isWanted: isWanted === true }));
      },
      activity: async () => {
        const activity = await deps.activity();
        return ok(activity === undefined ? {} : { activity });
      },
      deletedPhotos: async () => ok(await deps.deletedPhotos()),
      saveDeleted: ({ ids }) => {
        if (ids === undefined) return deps.saveDeleted();
        const wanted = Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
        return deps.saveDeleted(wanted);
      },
    },
  });
}
