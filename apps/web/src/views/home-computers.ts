import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { listRow } from "#design/components/list-row.ts";
import { presenceDot } from "#design/components/presence-dot.ts";
import { copy, t } from "../copy/copy";
import { foldersActor } from "../machines/folders-machine";
import { friendsActor } from "../machines/friends-machine";
import { presenceClockActor } from "../machines/presence-clock-machine";
import { pathFor } from "../machines/router-machine";
import { presenceWords } from "../utils/people";
import { presenceOf, type PresenceClock } from "../utils/presence";
import { homeComputers, type HomeComputer } from "../utils/home-computers";
import { personBadge } from "./person-badge";

/** "Connected" or "Unreachable": the one state word for a home computer. */
export function computerStatusWords(computer: HomeComputer, clock: PresenceClock): string {
  return presenceOf(computer, clock) === "connected"
    ? copy("home_computers.connected")
    : copy("home_computers.unreachable");
}

/** When an unreachable computer was last seen; nothing for one never seen, as "not connected yet" says no more. */
function lastSeenWords(computer: HomeComputer, clock: PresenceClock): string | undefined {
  return presenceOf(computer, clock) === "off" ? presenceWords(computer, clock) : undefined;
}

interface ComputerNameOptions {
  /** The people this phone saved as friends: identity to name. */
  names: Readonly<Record<string, string>>;
}

/** The name this phone saved for it, or else its name in the album. */
export function computerName(computer: HomeComputer, options: ComputerNameOptions): string {
  return options.names[computer.identity] || computer.name || copy("people.unknown_device");
}

interface ComputerRowOptions extends ComputerNameOptions {
  clock: PresenceClock;
}

function computerRow(computer: HomeComputer, options: ComputerRowOptions) {
  const { names, clock } = options;
  const name = computerName(computer, { names });
  const kind = presenceOf(computer, clock);
  const isConnected = kind === "connected";
  const words = computerStatusWords(computer, clock);
  const lastSeen = lastSeenWords(computer, clock);
  const statusColor = isConnected ? "text-muted" : "text-warn-fg";
  const dot = presenceDot({
    tone: isConnected ? "success" : "warning",
    label: words,
    size: "md",
    class: "shrink-0",
  });
  return html`<li class="flex items-center gap-3 py-3">
    ${personBadge({ name, identity: computer.identity })}
    <div class="min-w-0 flex-1">
      <p class="break-words text-sm font-medium text-fg">${name}</p>
      <p class="flex items-center gap-1.5 text-xs ${statusColor}">
        <span aria-hidden="true">${dot}</span>
        <span>${words}</span>
      </p>
      ${lastSeen ? html`<p class="text-xs text-muted">${lastSeen}</p>` : nothing}
    </div>
  </li>`;
}

/** The status and, when unreachable, since when. */
function statusLine(computer: HomeComputer, clock: PresenceClock): string {
  const words = computerStatusWords(computer, clock);
  const lastSeen = lastSeenWords(computer, clock);
  return lastSeen ? `${words} · ${lastSeen}` : words;
}

/** The row in Settings that opens the page. With one computer it says at once whether this phone can reach it. */
export function homeComputersRow() {
  return watch(foldersActor, ({ context }) =>
    watch(presenceClockActor, ({ context: clock }) => {
      const [only, ...others] = homeComputers([...context.folders, ...context.archived]);
      const isOne = only !== undefined && others.length === 0;
      return listRow({
        title: t("home_computers.title"),
        subtitle: isOne ? statusLine(only, clock) : "",
        href: pathFor("computers"),
        chevron: true,
      });
    }),
  );
}

function computerList(computers: readonly HomeComputer[], options: ComputerRowOptions) {
  if (computers.length === 0) {
    return html`<p class="text-sm text-muted">${t("home_computers.none")}</p>
      <a class="ui-btn-primary" href=${pathFor("photoAlbums")}>${t("gallery.albums")}</a>`;
  }
  const rows = computers.map((computer) => computerRow(computer, options));
  return html`<ul class="divide-y divide-line">
    ${rows}
  </ul>`;
}

/** Settings › Your computers: each home computer, Connected or Unreachable. */
export function homeComputersView() {
  return watch(foldersActor, ({ context }) =>
    watch(friendsActor, ({ context: { friends } }) =>
      watch(presenceClockActor, ({ context: clock }) => {
        const computers = homeComputers([...context.folders, ...context.archived]);
        const settingsPath = pathFor("settings");
        return html`<div class="mx-auto max-w-2xl space-y-4">
          <a class="text-sm text-muted hover:text-fg" href=${settingsPath}>${t("help.settings")}</a>
          <h1 class="text-2xl font-semibold tracking-tight text-fg">
            ${t("home_computers.title")}
          </h1>
          ${computerList(computers, { names: friends, clock })}
        </div>`;
      }),
    ),
  );
}
