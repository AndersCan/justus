import { errCode, type P2pLog } from "../p2p-log";
import type { Drive } from "../ports/drive-store.ts";
import type { Files, Paths } from "../ports/files.ts";
import { eraseVideo, videoPathsOf } from "./video-paths.ts";

/** One add into one drive. */
export interface VideoAdd {
  driveKey: string;
  id: string;
}

/**
 * Remembers on the disk which adds have begun to write. The app can be killed between the poster
 * and the video, and a poster without a video would stay in the album drive for good.
 */
export interface UnfinishedAdds {
  begin(add: VideoAdd): void;
  end(add: VideoAdd): void;
  /** Erases what adds from before this start left in the drive. Adds begun since then are not touched. */
  sweep(drive: Drive): Promise<void>;
}

export interface UnfinishedAddsDeps {
  /** Holds one empty file for each add under way, named `<drive key>-<id>`. */
  dir: string;
  fs: Pick<Files, "existsSync" | "mkdirSync" | "readdirSync" | "rmSync" | "writeFileSync">;
  path: Pick<Paths, "join">;
  log: P2pLog;
}

export function createUnfinishedAdds(deps: UnfinishedAddsDeps): UnfinishedAdds {
  const { dir, fs, path, log } = deps;
  const leftovers = new Set(fs.existsSync(dir) ? fs.readdirSync(dir).map(String) : []);
  const forget = (name: string) => fs.rmSync(path.join(dir, name), { force: true });

  async function sweepOne(drive: Drive, options: { name: string }): Promise<void> {
    const { name } = options;
    const id = name.slice(drive.key.length + 1);
    // Killed after the entry was written: the video is whole and stays.
    const isWhole = await drive.has(videoPathsOf(id).video);
    if (isWhole || (await eraseVideo(drive, { id, log }))) {
      forget(name);
    }
    log("video.sweep", { id, isWhole });
  }

  return {
    begin(add) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, nameOf(add)), "");
    },
    end(add) {
      try {
        forget(nameOf(add));
      } catch (thrown: unknown) {
        // The add itself is done; the next start finds the video whole and forgets it then.
        log("error", { where: "video.end", err: errCode(thrown) });
      }
    },
    async sweep(drive) {
      const names = [...leftovers].filter((name) => name.startsWith(`${drive.key}-`));
      for (const name of names) {
        leftovers.delete(name);
        try {
          await sweepOne(drive, { name });
        } catch (thrown: unknown) {
          // The file stays, so the next start tries again.
          log("error", { where: "video.sweep", err: errCode(thrown) });
        }
      }
    },
  };
}

function nameOf(add: VideoAdd): string {
  return `${add.driveKey}-${add.id}`;
}
