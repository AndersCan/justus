/** Phones that start on data written by an earlier version: see `fixtures/v0.6.0/README.md`. */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Net, Peer } from "./p2p-scenarios.ts";
import { trackTmpPath } from "./tmp-dirs.ts";

export type OldState = "normal" | "deleted" | "removed" | "left";

/** A delete note is passed on for some days only: without this the tests would fail once the data is older. */
function putAwayToday(dir: string): void {
  const file = join(dir, "justus.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  for (const album of saved.gone) album.at = Date.now();
  writeFileSync(file, JSON.stringify(saved));
}

/** Unpacks what v0.6.0 left on the phone of `name`, and starts the present code on it. */
export function startOld(net: Net, options: { state: OldState; name: string }): Promise<Peer> {
  const { state, name } = options;
  const dir = trackTmpPath(mkdtempSync(join(tmpdir(), `justus-old-${name}-`)));
  const packed = new URL(`fixtures/v0.6.0/${state}-${name.toLowerCase()}.tar.gz`, import.meta.url);
  execFileSync("tar", ["-xzf", packed.pathname, "-C", dir]);
  putAwayToday(dir);
  return net.peer(name, dir);
}
