import { type CoreError, err, type PluginBus } from "@ekrooh/bare/core";
import { isAllowedInKidMode } from "./allowed-events";

export const KID_MODE_REFUSED = "justus.web/kid-mode";

interface GuardBusOptions {
  isKidMode: () => boolean;
}

/** The answer to anything Kid mode keeps in. */
export function kidModeRefusal(what: string): [CoreError, null] {
  return err(KID_MODE_REFUSED, `${what} is refused while Kid mode is on`);
}

/** The bus every event leaves the page by. While Kid mode is on only looking gets through, whatever a button asks. */
export function guardBus(bus: PluginBus, options: GuardBusOptions): PluginBus {
  const { isKidMode } = options;
  return {
    dispatch(envelope) {
      const isRefused = isKidMode() && !isAllowedInKidMode(envelope);
      return isRefused ? "" : bus.dispatch(envelope);
    },
    async invoke(envelope) {
      const isRefused = isKidMode() && !isAllowedInKidMode(envelope);
      return isRefused ? kidModeRefusal(envelope.event) : bus.invoke(envelope);
    },
  };
}
