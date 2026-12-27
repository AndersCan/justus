import { copy } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { type HomeComputer, homeComputers } from "../utils/home-computers";
import { presenceOf } from "../utils/presence";
import { computerName } from "./home-computers";
import { showNotice } from "./confirm";

interface ComputerAlertOptions {
  /** Who the Admin took out; missing when somebody was let in. */
  removed?: RemovedPerson;
}

interface RemovedPerson {
  name: string;
  /** The keys that went: a computer taken out itself needs no alert. */
  keys: readonly string[];
}

/** The first home computer of these albums that this phone cannot reach now. Only one can be picked today. */
function computerOutOfReach(
  albumIds: readonly string[],
  options: ComputerAlertOptions,
): HomeComputer | undefined {
  const { folders, archived } = foldersActor.snapshot().context;
  const gone = options.removed?.keys ?? [];
  const albums = [...folders, ...archived].filter(
    ({ id, helper }) => albumIds.includes(id) && !gone.includes(helper?.key ?? ""),
  );
  const clock = presenceClockActor.snapshot().context;
  return homeComputers(albums).find((computer) => presenceOf(computer, clock) !== "connected");
}

/**
 * After the Admin let somebody in or took somebody out: says so when the album's home computer is out of
 * reach, as it may go on with the people it knew.
 */
export function alertIfComputerUnreachable(
  albumIds: readonly string[],
  options: ComputerAlertOptions = {},
): void {
  const computer = computerOutOfReach(albumIds, options);
  if (!computer) return;
  const { removed } = options;
  const name = computerName(computer, { names: friendsActor.snapshot().context.friends });
  const detail = removed
    ? copy("computer_alert.removed", { name: removed.name })
    : copy("computer_alert.let_in");
  showNotice({ title: copy("computer_alert.title", { computer: name }), detail });
}
