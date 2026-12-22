import { canPlayRecord, type Photo } from "@justus/core";
import { photoKey } from "../machines/gallery-machine";
import { videoPlayerEvents, videoPlayerMachine } from "../machines/video/player-machine";
import { isHeldHere, isHolderConnected } from "../utils/video-words";
import { focusAfterPress, keepFocusInViewer } from "./player-focus";
import { type AttachedVideo, attachVideo, type FetchPart, type VideoPlayer } from "./video-element";

/** The one format videos are shared in: H.264 High 4.1 with AAC sound. */
const SHARED_FORMAT = 'video/mp4; codecs="avc1.640029, mp4a.40.2"';

/** The video open in the viewer. */
export interface OpenVideo {
  key: string;
  actor: VideoPlayer;
  /** Given to the view's video element: joins it to the player, and lets go of it when it is gone. */
  joinElement: (element: Element | undefined) => void;
  /** Play was pressed. Call it inside the click handler. */
  play: () => void;
}

/** What the open video needs from the browser. */
export interface VideoBrowser {
  canPlayType: (format: string) => string;
  fetchPart: FetchPart;
}

export interface PhotoMoment {
  photo: Photo;
  now: number;
}

export interface OpenVideos {
  /** The open video for this photo: the current one, or a new one in its place. */
  openVideoFor: (moment: PhotoMoment) => OpenVideo;
  /** The photo's holders were read again, or time moved on. */
  photoRefreshed: (moment: PhotoMoment) => void;
  /** Stops the open video and its fetching. */
  closeVideo: () => void;
}

interface CurrentVideo extends OpenVideo {
  isHeld: boolean;
  letGo: () => void;
}

interface JoinedVideo {
  attached: AttachedVideo;
  video: HTMLVideoElement;
  stopFocus: () => void;
}

/** Keeps at most one open video, so two never play at once. */
export function openVideos(browser: VideoBrowser): OpenVideos {
  let current: CurrentVideo | undefined;
  function closeVideo(): void {
    current?.letGo();
    current = undefined;
  }
  function openVideoFor(moment: PhotoMoment): OpenVideo {
    if (current?.key === photoKey(moment.photo)) {
      return current;
    }
    closeVideo();
    current = newVideo(moment, { browser });
    return current;
  }
  function photoRefreshed(moment: PhotoMoment): void {
    if (current?.key === photoKey(moment.photo)) {
      tellHolders(current, moment);
    }
  }
  return { openVideoFor, photoRefreshed, closeVideo };
}

interface NewVideoOptions {
  browser: VideoBrowser;
}

function newVideo(moment: PhotoMoment, options: NewVideoOptions): CurrentVideo {
  const { photo } = moment;
  const { browser } = options;
  const isHeld = isHeldHere(photo);
  const actor = videoPlayerMachine.create({
    held: isHeld,
    holderConnected: isHolderConnected(moment),
    codecKnown: photo.video !== undefined && canPlayRecord(photo.video),
    canDecode: browser.canPlayType(SHARED_FORMAT) !== "",
  });
  let joined: JoinedVideo | undefined;
  function letGo(): void {
    joined?.stopFocus();
    joined?.attached.detach();
    joined = undefined;
  }
  function joinElement(element: Element | undefined): void {
    letGo();
    if (element instanceof HTMLVideoElement) {
      const { fetchPart } = browser;
      const attached = attachVideo({ video: element, actor, url: photo.url, fetchPart });
      joined = {
        attached,
        video: element,
        stopFocus: keepFocusInViewer({ video: element, actor }),
      };
    }
  }
  function play(): void {
    if (joined !== undefined) {
      joined.attached.play();
      focusAfterPress({ video: joined.video, actor });
    }
  }
  return { key: photoKey(photo), actor, isHeld, joinElement, letGo, play };
}

/** A connected holder is told each time, so a wait after a failed fetch tries again. */
function tellHolders(video: CurrentVideo, moment: PhotoMoment): void {
  if (!video.isHeld && isHeldHere(moment.photo)) {
    video.isHeld = true;
    video.actor.send(videoPlayerEvents.wholeVideoArrived.create());
  }
  const connected = isHolderConnected(moment);
  video.actor.send(videoPlayerEvents.holdersChanged.create({ connected }));
}
