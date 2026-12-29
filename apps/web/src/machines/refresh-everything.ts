import type { Snapshot } from "@mantaq/core";
import type { Reply } from "./actor-utils";
import type { FoldersActor } from "./folders-machine";
import type { GalleryActor } from "./gallery-machine";
import type { RequestsActor } from "./requests-machine";
import type { SyncActor } from "./sync-machine";

export interface RefreshedActors {
  gallery: GalleryActor;
  sync: SyncActor;
  folders: FoldersActor;
  requests: RequestsActor;
}

/** One list to read again: how to ask for it, and the states that say it is on its way or did not come. */
interface RefreshPart {
  actor: {
    snapshot(): Snapshot<unknown>;
    on(event: "change", options: { fn: () => void }): () => void;
  };
  ask: () => void;
  loading: string;
  notLoaded: string;
}

/** Asks for one list and waits until it is no longer loading. Resolves to whether the list is there. */
function partRefreshed(part: RefreshPart, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  part.ask();
  return new Promise((resolve) => {
    const stop = part.actor.on("change", { fn: check });
    signal.addEventListener("abort", onAbort, { once: true });
    /** Stops listening to the list and gives the answer. */
    function finish(ok: boolean) {
      stop();
      signal.removeEventListener("abort", onAbort);
      resolve(ok);
    }
    /** The refresh is over: the list is no longer waited for. */
    function onAbort() {
      finish(false);
    }
    /** The list changed; it is done once it is no longer loading. */
    function check() {
      const name = part.actor.snapshot().path[0];
      if (name === part.loading) return;
      finish(name !== part.notLoaded && name !== "__error");
    }
    check();
  });
}

/**
 * Reads the photos, the open album's status, the album list and the join requests again. Resolves once
 * none of them is loading, to an error when one could not be read. A list whose machine is busy, such as
 * photos while a delete is running, is left alone: it reads itself again when it is done.
 */
export async function refreshEverything(
  actors: RefreshedActors,
  signal: AbortSignal,
): Promise<Reply<true>> {
  const { gallery, sync, folders, requests } = actors;
  const parts: RefreshPart[] = [
    {
      actor: gallery,
      ask: () => gallery.send({ type: "LOAD" }),
      loading: "loadingPhotos",
      notLoaded: "couldNotLoadPhotos",
    },
    {
      actor: sync,
      ask: () => sync.send({ type: "REFRESH" }),
      loading: "checkingAlbum",
      notLoaded: "couldNotCheckAlbum",
    },
    {
      actor: folders,
      ask: () => folders.send({ type: "REFRESH" }),
      loading: "loadingAlbums",
      notLoaded: "couldNotLoadAlbums",
    },
    {
      actor: requests,
      ask: () => requests.send({ type: "REFRESH" }),
      loading: "loadingRequests",
      notLoaded: "couldNotLoadRequests",
    },
  ];
  const refreshed = await Promise.all(parts.map((part) => partRefreshed(part, signal)));
  return refreshed.every(Boolean)
    ? [null, true]
    : [new Error("refresh: a list did not load"), null];
}
