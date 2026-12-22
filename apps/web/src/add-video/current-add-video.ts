import type { AddVideo } from "./create-add-video";

let current: AddVideo | undefined;

/** The app's one add-video job. Undefined while videos are switched off. */
export function currentAddVideo(): AddVideo | undefined {
  return current;
}

/** Call before the first render, with what `startAddVideo` answered. */
export function useAddVideo(addVideo: AddVideo | undefined): void {
  current = addVideo;
}
