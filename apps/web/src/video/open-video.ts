import { canPlayRecord, type Photo } from "@justus/core";
import { photoKey } from "../machines/gallery-machine";
import { videoPlayerEvents, videoPlayerMachine } from "../machines/video/player-machine";
import { readVideoSound, writeVideoSound } from "../utils/video-sound";
import { isHeldHere, isHolderConnected } from "../utils/video-words";
import { focusAfterPress, keepFocusInViewer } from "./player-focus";
import {
  type AttachedVideo,
  attachVideo,
  type FetchPart,
  type StartRefusal,
  type VideoPlayer,
} from "./video-element";

/** The one format videos are shared in: H.264 High 4.1 with AAC sound. */
const SHARED_FORMAT = 'video/mp4; codecs="avc1.640029, mp4a.40.2"';

/** A phone that changes networks may lose its connection and open the next one within a second or two. */
const SHORT_DROP_MS = 2000;

/** The video open in the viewer. */
export interface OpenVideo {
  key: string;
  actor: VideoPlayer;
  /** Given to the view's video element: joins it to the player, and lets go of it when it is gone. */
  joinElement: (element: Element | undefined) => void;
  /** Play was pressed. Call it inside the click handler. */
  play: () => void;
  /** The person asked for the sound of a muted video. Call it inside the click handler. */
  turnSoundOn: () => void;
}

/** What the open video needs from the browser. */
export interface VideoBrowser {
  canPlayType: (format: string) => string;
  /** Whether the person asked for less motion, so nothing moves before a press. */
  isMotionReduced: () => boolean;
  fetchPart: FetchPart;
  /** Whether this video may be fetched from another phone without a press. */
  mayFetchUnasked: (photo: Photo) => boolean;
  /** Calls back after each report of the connection. */
  onNetworkSeen: (listener: () => void) => unknown;
  /** Whether one of this person's computers is connected now. */
  isOwnComputerOnline: () => boolean;
  /** Calls back after each read of this person's computers. */
  onOwnComputersRead: (listener: () => void) => unknown;
}

export interface OpenVideos {
  /** The open video for this photo: the current one, or a new one in its place. */
  openVideoFor: (photo: Photo) => OpenVideo;
  /** The photo's holders were read again. */
  photoRefreshed: (photo: Photo) => void;
  /** Stops the open video and its fetching. */
  closeVideo: () => void;
}

interface CurrentVideo extends OpenVideo {
  /** The photo as its holders were last read. */
  photo: Photo;
  /** Whether the last telling said a holder or computer is reachable. */
  isReached: boolean;
  isHeld: boolean;
  /** Runs while the last phone with the video is gone, but for too short a time to say so. */
  dropTimer: ReturnType<typeof setTimeout> | undefined;
  /** Stops a video that may no longer be fetched without a press. */
  stopIfUnasked: () => void;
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
    clearTimeout(current?.dropTimer);
    current?.letGo();
    current = undefined;
  }
  function openVideoFor(photo: Photo): OpenVideo {
    if (current?.key === photoKey(photo)) {
      return current;
    }
    closeVideo();
    current = newVideo(photo, { browser });
    return current;
  }
  function photoRefreshed(photo: Photo): void {
    if (current?.key === photoKey(photo)) {
      current.photo = photo;
      tellHolders(current, { photo, browser });
    }
  }
  browser.onNetworkSeen(() => current?.stopIfUnasked());
  // Told only when the photo's reachability changed: a read that changes nothing must not restart a wait.
  browser.onOwnComputersRead(() => {
    if (current === undefined || isReachable(current.photo, browser) === current.isReached) return;
    tellHolders(current, { photo: current.photo, browser });
  });
  return { openVideoFor, photoRefreshed, closeVideo };
}

interface NewVideoOptions {
  browser: VideoBrowser;
}

function newVideo(photo: Photo, options: NewVideoOptions): CurrentVideo {
  const { browser } = options;
  const isReached = isReachable(photo, browser);
  const actor = videoPlayerMachine.create({
    held: isHeldHere(photo),
    holderConnected: isReached,
    codecKnown: photo.video !== undefined && canPlayRecord(photo.video),
    canDecode: browser.canPlayType(SHARED_FORMAT) !== "",
  });
  let joined: JoinedVideo | undefined;
  // The silence this code set at a start, which a press on play takes away.
  let isMutedByStart = false;
  // A start by itself that plays with sound and has not been refused yet.
  let isStartingWithSound = false;
  // Started by itself, and play was not pressed since.
  let hasStartedItself = false;
  // The person pressed play or asked for the sound, so the video may use data from then on.
  let isAskedFor = false;
  /** The one rule for moving this video's bytes, at opening and before each new load. */
  function mayFetch(): boolean {
    return isAskedFor || actor.snapshot().context.held || browser.mayFetchUnasked(photo);
  }
  const { held: isHeld } = actor.snapshot().context;
  // Decided once, so nothing starts by surprise later. Only a connected phone with the video starts it by itself: a computer never does. Holders not known yet are no connected phone.
  const isInReach = isHeld || (photo.holders !== undefined && isHolderConnected(photo));
  let canStartItself = !browser.isMotionReduced() && isInReach && mayFetch();
  function startItself(mine: JoinedVideo): void {
    canStartItself = false;
    hasStartedItself = true;
    const sound = readVideoSound();
    const isSilent = sound !== "on";
    // Silence the person chose stays through a press on play; the start's own silence does not.
    isMutedByStart = sound === undefined;
    isStartingWithSound = !isSilent;
    if (isSilent) mine.attached.setMuted(true);
    // The view is still drawing the element, and playing draws the view again.
    queueMicrotask(() => {
      if (joined !== mine) return;
      // Loading the video makes the browser drop its own word on the mute.
      if (isSilent) actor.send(videoPlayerEvents.soundChanged.create({ isOff: true }));
      mine.attached.play();
    });
  }
  /** A saved silence holds for a video that waits for a press too; a press on play does not take it away. */
  function silenceSaved(mine: JoinedVideo): void {
    mine.attached.setMuted(true);
    // The view is still drawing the element, so the actor is told in a microtask.
    queueMicrotask(() => {
      if (joined === mine) actor.send(videoPlayerEvents.soundChanged.create({ isOff: true }));
    });
  }
  /** A start by itself with sound is muted and tried once more, saving nothing. Refused again, it shows the play button, whose press has sound. */
  function startRefused(): StartRefusal {
    if (isStartingWithSound && joined !== undefined) {
      isStartingWithSound = false;
      isMutedByStart = true;
      joined.attached.setMuted(true);
      actor.send(videoPlayerEvents.soundChanged.create({ isOff: true }));
      return "tryAgain";
    }
    return hasStartedItself ? "backToStart" : "pause";
  }
  /** The person changed the mute in the video's own controls. */
  function soundChosen(isOff: boolean): void {
    isMutedByStart = false;
    isStartingWithSound = false;
    isAskedFor ||= !isOff;
    writeVideoSound(isOff ? "off" : "on");
  }
  function letGo(): void {
    joined?.stopFocus();
    joined?.attached.detach();
    joined = undefined;
  }
  function joinElement(element: Element | undefined): void {
    letGo();
    if (element instanceof HTMLVideoElement) {
      const { fetchPart } = browser;
      const attached = attachVideo({
        video: element,
        actor,
        url: photo.url,
        fetchPart,
        onSoundChosen: soundChosen,
        onStartRefused: startRefused,
        onDevicePlay: () => {
          isAskedFor = true;
        },
        mayFetch,
      });
      const mine: JoinedVideo = {
        attached,
        video: element,
        stopFocus: keepFocusInViewer({ video: element, actor }),
      };
      joined = mine;
      const isPageShown = element.ownerDocument.visibilityState !== "hidden";
      const isStarting = canStartItself && isPageShown && mayFetch();
      if (isStarting) {
        startItself(mine);
      } else if (readVideoSound() === "off") {
        silenceSaved(mine);
      }
    }
  }
  function play(): void {
    if (joined !== undefined) {
      // A press asks for the sound too. Silence the person chose stays.
      if (isMutedByStart) joined.attached.setMuted(false);
      actor.send(videoPlayerEvents.soundChanged.create({ isOff: joined.video.muted }));
      isMutedByStart = false;
      isStartingWithSound = false;
      hasStartedItself = false;
      isAskedFor = true;
      joined.attached.play();
      focusAfterPress({ video: joined.video, actor });
    }
  }
  function turnSoundOn(): void {
    if (joined !== undefined) {
      isMutedByStart = false;
      isAskedFor = true;
      joined.attached.setMuted(false);
      writeVideoSound("on");
      // The button leaves with the silence.
      joined.video.focus();
    }
  }
  function stopIfUnasked(): void {
    if (!mayFetch()) joined?.attached.stopFetching();
  }
  return {
    key: photoKey(photo),
    photo,
    isReached,
    actor,
    isHeld,
    dropTimer: undefined,
    stopIfUnasked,
    joinElement,
    letGo,
    play,
    turnSoundOn,
  };
}

/** A phone with the video, or one of this person's computers, that is connected now. A removed video has no holder. */
function isReachable(photo: Photo, browser: VideoBrowser): boolean {
  if (isHolderConnected(photo)) return true;
  return (
    photo.holders !== undefined && photo.holders.kind !== "removed" && browser.isOwnComputerOnline()
  );
}

interface TellHoldersOptions {
  photo: Photo;
  browser: VideoBrowser;
}

/** A connected holder is told each time, so a wait after a failed fetch tries again. A lost one is told once the drop has lasted. */
function tellHolders(video: CurrentVideo, options: TellHoldersOptions): void {
  const { photo, browser } = options;
  if (!video.isHeld && isHeldHere(photo)) {
    video.isHeld = true;
    video.actor.send(videoPlayerEvents.wholeVideoArrived.create());
  }
  // A phone that is back makes a waiting video load again.
  video.stopIfUnasked();
  video.isReached = isReachable(photo, browser);
  if (video.isReached) {
    clearTimeout(video.dropTimer);
    video.dropTimer = undefined;
    video.actor.send(videoPlayerEvents.holdersChanged.create({ connected: true }));
    return;
  }
  video.dropTimer ??= setTimeout(() => {
    video.actor.send(videoPlayerEvents.holdersChanged.create({ connected: false }));
  }, SHORT_DROP_MS);
}
