import { watch } from "@mantaq/lit";
import { html, nothing } from "lit-html";
import { repeat } from "lit-html/directives/repeat.js";
import type { LogEntry, LogLevel } from "@justus/core";
import { LOGS_VIEW_MAX_ENTRIES } from "@justus/core";
import { gateway } from "../gateway";
import { isStoreApp } from "../utils/is-store-app";
import {
  availableSources,
  logsMachine,
  logKey,
  logsEvents,
  visibleEntries,
  type LogsActor,
} from "../machines/logs-machine";
import { groupLogEntries, type LogGroup } from "./log-groups";
import { settingsLink } from "./back-links";
import { toast } from "./toast";
import { onPageChange, pathFor } from "../machines/router-machine";
import { listRow } from "#design/components/list-row.ts";

import { copy, t } from "../copy/copy";
/** Tailwind color classes per severity (vision: trust-colored, legible). */
export function severityClasses(level: LogLevel): string {
  switch (level) {
    case "error":
      return "border-l-danger text-danger-fg";
    case "warn":
      return "border-l-warn text-warn-fg";
    case "debug":
      return "border-l-line text-muted";
    default:
      return "border-l-ok text-fg";
  }
}

/** Compact, copy-paste-stable text line for a log entry. */
export function formatLogLine(e: LogEntry): string {
  const t = new Date(e.ts);
  const ts = `${t.toISOString().slice(0, 19)}.${String(t.getMilliseconds()).padStart(3, "0")}`;
  const tag = e.tag ? ` [${e.tag}]` : "";
  return `${ts} ${e.level.toUpperCase()}${tag} (${e.source}) ${e.message}`;
}

/** Render an unknown error to a human-readable string (never `[object Object]`). */
function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    return JSON.stringify(e);
  } catch {
    return String(e);
  }
}

/** Every kept line that passes the filters, not only what the page shows. Same-origin in the shell. */
export function buildLogDownloadUrl(filter: LogFilter): string {
  const q = new URLSearchParams({ files: "all" });
  if (filter.level) q.set("level", filter.level);
  if (filter.sources?.length) q.set("sources", filter.sources.join(","));
  return `/__logs?${q.toString()}`;
}

interface LogFilter {
  level?: LogLevel;
  sources?: string[];
}

export type LogsFetch = (opts: {
  tail?: number;
  level?: LogLevel;
  sources?: string[];
}) => Promise<[unknown, { entries: LogEntry[] } | null]>;

export interface LogsControllerDeps {
  fetchLogs: LogsFetch;
  clearLogs: () => Promise<[unknown, { cleared: number } | null]>;
  /** Answers whether the person got the file, or the sheet to send it. */
  downloadLogs: (filter: LogFilter) => Promise<boolean>;
  intervalMs?: number;
}

export interface LogsController {
  actor: LogsActor;
  start(): void;
  stop(): void;
  refresh(): Promise<void>;
  setLevel(level: LogLevel | "all"): void;
  toggleSource(source: string): void;
  setPaused(paused: boolean): void;
  toggleTechnical(): void;
  clear(): Promise<boolean>;
  download(): Promise<void>;
}

export function createLogsController(deps: LogsControllerDeps): LogsController {
  const intervalMs = deps.intervalMs ?? 2000;
  const actor = logsMachine.create({});
  const send = actor.send.bind(actor);

  let timer: ReturnType<typeof setInterval> | undefined;
  let stopped = true;

  function currentFilter(): LogFilter {
    const { level, sources } = actor.snapshot().context;
    return {
      ...(level !== "all" ? { level } : {}),
      ...(sources.length ? { sources } : {}),
    };
  }

  async function refresh() {
    if (stopped) return;
    send(logsEvents.loadingStarted.create());
    const [err, res] = await deps.fetchLogs({ tail: LOGS_VIEW_MAX_ENTRIES, ...currentFilter() });
    if (err) {
      // The console goes into the log itself: said once, not at every try.
      if (actor.snapshot().context.error === undefined) {
        console.error("[logs]", errorMessage(err));
      }
      send(logsEvents.loadFailed.create({ message: errorMessage(err) }));
      return;
    }
    send(logsEvents.loaded.create({ entries: res?.entries ?? [], at: Date.now() }));
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    void refresh();
    timer = setInterval(() => {
      if (!actor.snapshot().context.paused) void refresh();
    }, intervalMs);
  }

  function stop() {
    stopped = true;
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }

  function setLevel(level: LogLevel | "all") {
    send(logsEvents.levelChosen.create({ level }));
    void refresh();
  }

  function toggleSource(source: string) {
    send(logsEvents.sourceToggled.create({ source }));
    void refresh();
  }

  function setPaused(paused: boolean) {
    send(logsEvents.paused.create({ paused }));
  }

  function toggleTechnical() {
    send(logsEvents.technicalToggled.create());
  }

  async function clear(): Promise<boolean> {
    const [err] = await deps.clearLogs();
    if (err) {
      console.error("[logs]", errorMessage(err));
      return false;
    }
    send(logsEvents.cleared.create({ at: Date.now() }));
    return true;
  }

  /** One at a time: a second one would remove the file that the first still hands over. */
  async function download(): Promise<void> {
    if (actor.snapshot().context.downloading) return;
    send(logsEvents.downloadStarted.create());
    const isDone = await deps.downloadLogs(currentFilter()).catch(() => false);
    send(logsEvents.downloadEnded.create());
    if (!isDone) toast(copy("logs.couldn_t_download_logs"));
  }

  return {
    actor,
    start,
    stop,
    refresh,
    setLevel,
    toggleSource,
    setPaused,
    toggleTechnical,
    clear,
    download,
  };
}

/** The store apps' web views save no files, so there the worklet writes one and the phone's share sheet takes it. */
async function shareLogFile(filter: LogFilter): Promise<boolean> {
  const [saveError, saved] = await gateway.logs.save(filter);
  if (saveError || !saved) return false;
  const [sendError] = await gateway.share.sendLogs(saved.name);
  return !sendError;
}

async function downloadLogFile(filter: LogFilter): Promise<boolean> {
  try {
    const response = await fetch(buildLogDownloadUrl(filter));
    if (!response.ok) return false;
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = `justus-logs-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.txt`;
    link.click();
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

/** The live Logs controller the panel binds to (talks to the worklet backend). */
export const logsController = createLogsController({
  fetchLogs: (opts) => gateway.logs.view(opts),
  clearLogs: () => gateway.logs.clear(),
  downloadLogs: (filter) => (isStoreApp() ? shareLogFile(filter) : downloadLogFile(filter)),
});

/** Stops the tail when the Logs page is left, so nothing polls in the background; it is live again at the next visit. Registered once. */
let leaveHookSet = false;
function stopOnLeave() {
  if (leaveHookSet) return;
  leaveHookSet = true;
  onPageChange((page, old) => {
    if (old?.route !== "logs" || page?.route === "logs") return;
    logsController.stop();
    logsController.setPaused(false);
  });
}

async function copyAll(entries: LogEntry[]) {
  const text = entries.map(formatLogLine).join("\n");
  try {
    await navigator.clipboard.writeText(text);
    toast(copy("logs.logs_copied"));
  } catch {
    toast(copy("logs.couldn_t_copy_select_and"));
  }
}

/** The Settings row that opens the Logs page. */
export function logsRow() {
  return listRow({
    title: t("logs.live_logs"),
    subtitle: t("logs.what_it_shows"),
    href: pathFor("logs"),
    chevron: true,
  });
}

/** The Logs page: a live tail that polls only while it is on screen. */
export function logsPage() {
  logsController.start();
  stopOnLeave();
  const c = logsController;
  return watch(c.actor, (s) =>
    logsBody({
      ...s.context,
      available: availableSources(s),
      visible: visibleEntries(s),
      c,
    }),
  );
}

function logsBody(ctx: {
  error: string | undefined;
  loading: boolean;
  downloading: boolean;
  paused: boolean;
  technical: boolean;
  updatedAt: number | undefined;
  level: LogLevel | "all";
  available: string[];
  sources: string[];
  visible: LogEntry[];
  c: LogsController;
}) {
  const { error, loading, downloading, paused, technical, updatedAt, level } = ctx;
  const { available, sources, visible, c } = ctx;
  const groups = groupLogEntries(visible);
  const plain = groups.filter((group) => group.sentence !== undefined);
  const shown = technical ? groups : plain;
  const technicalCount = groups.length - plain.length;
  const errorLine = error
    ? html`<p class="text-sm text-danger-fg">${t("logs.couldn_t_load_logs")}</p>`
    : nothing;
  const isEmpty = shown.length === 0;
  const whyEmpty = error && technicalCount === 0 ? errorLine : emptyText(technicalCount);
  // A chosen source stays, so that it can be turned off when its lines are gone.
  const offered = [...new Set([...available, ...sources])];
  return html`
    <div
      class="mx-auto flex h-[calc(100dvh-7rem-max(1.5rem,env(safe-area-inset-top)))] min-h-[36rem] max-w-2xl flex-col gap-3 md:h-[calc(100dvh-4rem)]"
    >
      <div>${settingsLink()}</div>
      <div class="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h1 class="text-2xl font-semibold tracking-tight text-fg">${t("logs.live_logs")}</h1>
        <div class="flex items-center gap-2 text-xs text-muted">
          ${updatedAt && !paused ? html`<span>${t("logs.updated", { time: new Date(updatedAt).toLocaleTimeString() })}</span>` : null}
          ${loading ? html`<span class="h-2 w-2 animate-pulse rounded-full bg-warn"></span>` : null}
          ${
            paused
              ? html`<button class="ui-btn-ghost" @click=${() => c.setPaused(false)}>
                  ${t("logs.resume_live")}
                </button>`
              : null
          }
        </div>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <label class="text-xs text-muted" for="log-level">${t("logs.severity")}</label>
        <select
          id="log-level"
          class="ui-input w-auto py-1"
          @change=${(e: Event) => {
            const v = (e.target as HTMLSelectElement).value;
            c.setLevel(v as LogLevel | "all");
          }}
        >
          <option value="all" ?selected=${level === "all"}>${copy("logs.all")}</option>
          <option value="debug" ?selected=${level === "debug"}>${copy("logs.debug")}</option>
          <option value="info" ?selected=${level === "info"}>${copy("logs.info")}</option>
          <option value="warn" ?selected=${level === "warn"}>${copy("logs.warn")}</option>
          <option value="error" ?selected=${level === "error"}>${copy("logs.error")}</option>
        </select>

        ${offered.length === 0 ? nothing : sourceChips(offered, { chosen: sources, onTap: (source) => c.toggleSource(source) })}

        <span class="ml-auto flex gap-2">
          <button
            class="ui-btn-ghost"
            @click=${() => void copyAll(visible)}
            ?disabled=${visible.length === 0}
          >
            ${t("invite.copy")}
          </button>
          <button
            class="ui-btn-ghost"
            @click=${() => void c.download()}
            ?disabled=${visible.length === 0 || downloading}
          >
            ${t("logs.download")}
          </button>
        </span>
      </div>

      ${isEmpty && whyEmpty === errorLine ? nothing : errorLine}

      ${technicalCount === 0 ? nothing : technicalButton({ isShown: technical, count: technicalCount, onTap: () => c.toggleTechnical() })}

      <div
        class="min-h-0 flex-1 overflow-auto rounded-2xl border border-line p-3"
        @scroll=${() => {
          if (!c.actor.snapshot().context.paused) c.setPaused(true);
        }}
      >
        ${isEmpty ? whyEmpty : logGroups(shown)}
      </div>

      <button
        class="ui-btn-ghost self-end text-danger-fg"
        @click=${() =>
          void c
            .clear()
            .then((ok) => toast(ok ? copy("logs.logs_cleared") : copy("logs.couldn_t_clear_logs")))}
      >
        ${t("logs.clear")}
      </button>
    </div>
  `;
}

interface SourceChipsOptions {
  chosen: readonly string[];
  onTap: (source: string) => void;
}

/** The parts of the app that lines come from; the word and its chips stay together on a narrow screen. */
function sourceChips(offered: readonly string[], options: SourceChipsOptions) {
  const { chosen, onTap } = options;
  const chips = offered.map(
    (source) => html`<button
      class=${chosen.includes(source) ? "ui-chip-on" : "ui-chip"}
      @click=${() => onTap(source)}
      aria-pressed=${chosen.includes(source)}
    >
      ${source}
    </button>`,
  );
  return html`<span class="flex flex-wrap items-center gap-2">
    <span class="text-xs text-muted">${t("logs.source")}</span>
    ${chips}
  </span>`;
}

interface TechnicalButtonOptions {
  isShown: boolean;
  /** How many entries it shows or hides. */
  count: number;
  onTap: () => void;
}

/** Shows or hides the entries without plain words. Its label says which. */
function technicalButton(options: TechnicalButtonOptions) {
  const { isShown, count, onTap } = options;
  const label = isShown
    ? t("logs.hide_technical_entries", { n: count })
    : t("logs.show_technical_entries", { n: count });
  return html`
    <button class="ui-btn-ghost mb-3 w-full" type="button" @click=${onTap}>${label}</button>
  `;
}

/** Nothing at all, or only technical entries while they are hidden. */
function emptyText(technicalCount: number) {
  const text = technicalCount === 0 ? t("logs.no_log_entries_yet") : t("logs.only_technical_lines");
  return html`<p class="text-xs text-muted">${text}</p>`;
}

/** The groups in the order given, kept by key so a new line leaves the other rows and what is open alone. */
export function logGroups(groups: readonly LogGroup[]) {
  return repeat(
    groups,
    (group) => group.key,
    (group) =>
      html`<div class="justus-log-line mb-2" data-log-key=${group.key}>${groupRow(group)}</div>`,
  );
}

/** Plain words first, and the technical lines behind a tap. A group without plain words is only its lines. */
function groupRow(group: LogGroup) {
  if (group.sentence === undefined) return logLines(group.entries);
  const time = new Date(group.ts).toLocaleTimeString();
  return html`
    <details class="border-l-2 pl-2 ${severityClasses(group.level)}">
      <summary class="min-h-11 cursor-pointer list-none py-1 text-sm text-fg">
        ${group.sentence}
        <span class="block text-xs text-muted">
          ${time} · ${t("error_details.details")}
        </span>
      </summary>
      <div class="mt-1">${logLines(group.entries)}</div>
    </details>
  `;
}

/** The lines as they are in the log, in the order given. */
function logLines(entries: readonly LogEntry[]) {
  return repeat(
    entries,
    logKey,
    (e) => html`
      <div
        class="border-l-2 px-2 py-0.5 font-mono text-[11px] leading-relaxed break-words ${severityClasses(e.level)}"
      >
        <span class="opacity-70">${new Date(e.ts).toISOString().slice(11, 23)}</span>
        <span class="font-semibold">${e.level.toUpperCase()}</span>
        ${e.tag ? html`<span class="opacity-70"> [${e.tag}]</span>` : null}
        <span class="opacity-70"> (${e.source})</span>
        ${e.message}
      </div>
    `,
  );
}
