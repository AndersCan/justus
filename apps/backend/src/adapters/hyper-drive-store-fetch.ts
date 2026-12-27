import type { DownloadResult } from "../ports/drive-store";
import { fetchFile, listenBlocks } from "./drive-range";
import { type Blob, hasWrongBlock, watchBlocks, WrongBlockError } from "./file-blocks";
import type { Download } from "./hyper-drive-store-uses";

interface FetchOptions {
  path: string;
  timeoutMs: number;
  entryMs: number;
  download: Download;
  onBlock: (bytes: number) => void;
}

/**
 * `fetchFile` that `download` can stop. It fetches through a session of its own: closing that ends the fetch
 * and takes back what it asked phones for. "timedOut" when it was stopped.
 */
export async function fetchStoppable(raw: any, options: FetchOptions): Promise<DownloadResult> {
  const { path, timeoutMs, entryMs, download, onBlock } = options;
  let blob: Blob | undefined;
  let session: { close(): Promise<unknown> } | undefined;
  let isOver = false;
  const source = {
    writable: raw.writable,
    async entry(name: string, lookup: object) {
      const node = await raw.entry(name, lookup);
      blob = node?.value.blob ?? undefined;
      return node;
    },
    async getBlobs() {
      const { core } = await raw.getBlobs();
      // The drive's own session remembers wrong blocks for as long as the drive is open.
      watchBlocks(core, { onBlock });
      if (blob && hasWrongBlock(core, blob)) throw new WrongBlockError();
      // What opens after the fetch gave up would never be closed.
      if (isOver || download.isStopped()) throw new Error("the download has ended");
      const own = core.session();
      session = own;
      download.onStop(() => own.close());
      await own.ready();
      return { core: own };
    },
  };
  listenBlocks(source, { onBlock });
  try {
    return await fetchFile(source, path, { timeoutMs, entryMs });
  } catch (error: unknown) {
    if (download.isStopped()) return "timedOut";
    if (error instanceof WrongBlockError) return "missing";
    throw error;
  } finally {
    isOver = true;
    await session?.close();
  }
}
