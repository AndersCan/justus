/** Phones that start on data written by an earlier version: see the README of each folder in `fixtures/`. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Net, Peer } from "./p2p-scenarios.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

export type OldState =
  | "normal"
  | "deleted"
  | "removed"
  | "left"
  | "plain"
  | "handed"
  | "moved"
  | "stranger";
export type OldVersion = "v0.5.0" | "v0.6.0" | "v1.4.0";

/** A delete note is passed on for some days only: without this the tests would fail once the data is older. */
function putAwayToday(dir: string): void {
  const file = join(dir, "justus.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  for (const album of saved.gone) album.at = Date.now();
  writeFileSync(file, JSON.stringify(saved));
}

interface OldData {
  state: OldState;
  name: string;
  version?: OldVersion;
}

/** Unpacks what `version` (v0.6.0 when not said) left on the phone of `name`; gives the folder. */
export function unpackOld(options: OldData): string {
  const { state, name, version = "v0.6.0" } = options;
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), `justus-old-${name}-`)));
  const file = `fixtures/${version}/${state}-${name.toLowerCase()}.tar.gz`;
  execFileSync("tar", ["-xzf", new URL(file, import.meta.url).pathname, "-C", dir]);
  putAwayToday(dir);
  return dir;
}

/** Starts the present code on what `version` left on the phone of `name`. */
export function startOld(net: Net, options: OldData): Promise<Peer> {
  return net.peer(options.name, unpackOld(options));
}
