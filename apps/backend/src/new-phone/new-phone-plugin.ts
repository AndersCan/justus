import { type CoreError, definePlugin, type Either, err } from "@ekrooh/bare/core";
import { NewPhoneError, newPhoneSpecs, type NewPhoneSummary } from "@justus/core";
import { cutName } from "../cut-name";
import { MAX_COMPUTER_NAME } from "../devices/device-texts";
import { isHexKey, peerName } from "../membership/records";
import type { NewPhoneCodes, NewPhoneRefusal } from "./new-phone-code";

export interface NewPhonePluginOptions {
  codes: () => Promise<NewPhoneCodes>;
}

const REFUSED: Record<NewPhoneRefusal, { code: string; message: string }> = {
  notOwned: { code: NewPhoneError.NOT_OWNED, message: "this device is nobody's computer" },
  used: { code: NewPhoneError.NOT_NEW, message: "this phone is not new" },
  notFound: { code: NewPhoneError.NOT_FOUND, message: "no such new phone" },
  notReplaced: {
    code: NewPhoneError.NOT_REPLACED,
    message: "this phone was not replaced or refused",
  },
  notSaved: { code: NewPhoneError.WRITE_FAILED, message: "could not save the answer" },
};

/** The `justus.newPhone` plugin: a new phone gets the albums of a lost one back from a computer. */
export function createNewPhonePlugin(deps: NewPhonePluginOptions) {
  async function answer(
    refusal: NewPhoneRefusal | undefined,
  ): Promise<Either<CoreError, NewPhoneSummary>> {
    if (refusal === undefined) return [null, (await deps.codes()).read()];
    const { code, message } = REFUSED[refusal];
    return err(code, message);
  }

  return definePlugin("justus.newPhone", newPhoneSpecs, {
    capabilities: ["newPhone"],
    invoke: {
      read: async () => answer(undefined),
      showCode: async () => answer((await deps.codes()).showCode()),
      hideCode: async () => {
        (await deps.codes()).hideCode();
        return answer(undefined);
      },
      bring: async (args) => {
        const { secret, computer } = args;
        if (!isHexKey(secret) || !isHexKey(computer)) {
          return err(NewPhoneError.INVALID_CODE, "not a code for a new phone");
        }
        const code = {
          secret: secret.toLowerCase(),
          computer: computer.toLowerCase(),
          name: cutName(peerName(args.name, "Computer"), { max: MAX_COMPUTER_NAME }),
        };
        return answer((await deps.codes()).bring(code));
      },
      stopBringing: async () => {
        (await deps.codes()).stopBringing();
        return answer(undefined);
      },
      answer: async (args) => {
        const phone = String(args.phone).toLowerCase();
        return answer(await (await deps.codes()).answer({ phone, isMine: args.isMine === true }));
      },
      startOver: async ({ isWanted }) => {
        return answer((await deps.codes()).startOver({ isWanted: isWanted === true }));
      },
    },
  });
}
