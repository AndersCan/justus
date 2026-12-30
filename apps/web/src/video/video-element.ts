import { videoPlayerEvents, type videoPlayerMachine } from "../machines/video/player-machine";

export type VideoPlayer = ReturnType<typeof videoPlayerMachine.create>;

/** Asks for a part of the video, to tell a file this device cannot decode from one nobody can send. */
export type FetchPart = (url: string, init: RequestInit) => Promise<Response>;

/** What follows a refusal: one more try now that the video is muted, the poster as before the start, or a pause with the device's own controls. */
export type StartRefusal = "tryAgain" | "backToStart" | "pause";

export interface AttachVideoOptions {
  video: HTMLVideoElement;
  actor: VideoPlayer;
  url: string;
  fetchPart: FetchPart;
  /** The person muted or unmuted the video in its own controls, once its length is known. */
  onSoundChosen?: (isOff: boolean) => void;
  /** The browser refused to play. Without an answer the video pauses. */
  onStartRefused?: () => StartRefusal;
  /** The person started the video with the device's own play button. */
  onDevicePlay?: () => void;
  /** Whether the video may be fetched now. Asked before each new try; a no ends the tries as `stopFetching` does. */
  mayFetch?: () => boolean;
}

export interface AttachedVideo {
  /** Play was pressed. Call it inside the click handler: iOS starts sound only from there. */
  play(): void;
  /** Mutes or unmutes the video because this code does it. Such a change is never the person's choice. */
  setMuted(isMuted: boolean): void;
  /** Drops the source and goes back to the poster. A press on play loads the video again and goes on at the same place. */
  stopFetching(): void;
  /** Stops the video and its fetching for good. */
  detach(): void;
}

/** Safari on iPhone has its own full screen for a video. */
interface PhoneVideo extends HTMLVideoElement {
  webkitDisplayingFullscreen?: boolean;
  webkitExitFullscreen?: () => void;
}

/** What the backend answers when this phone has too little free space to fetch the video. */
const NO_SPACE_STATUS = 507;

/** The video element's error codes; named here because the constants need a DOM. */
const NETWORK_ERROR = 2;
const DECODE_ERROR = 3;
const SOURCE_ERROR = 4;

/** One refusal can be a phone that came back just after the load failed; the next load has the video to read. */
const REFUSALS_TO_GIVE_UP = 2;

/** A slow link can miss the backend's time limit while its phone stays connected, so no news of a holder comes. The last wait repeats while the viewer is open, because the viewer says that it keeps trying. */
const RETRY_WAITS_MS = [1_000, 2_000, 4_000, 8_000, 16_000];

const LAST_WAIT_MS = 30_000;

/** Twice the backend's own limit for one step, so a link that still moves, however slowly, is never cut off. */
const NO_DATA_LIMIT_MS = 20_000;

/** The clock is reported about four times a second, so one that stands still this long has nothing left to play. */
const CLOCK_LIMIT_MS = 2_000;

/** A load that plays this long works. One that plays for a moment only may be the same fault again, so the wait before the next try goes on growing. */
const STEADY_PLAY_MS = 20_000;

/** From this ready state on, the element has video to play and waits for no data. */
const HAS_VIDEO_TO_PLAY = 3;

/** From this ready state on, the element knows its length. */
const HAS_LENGTH = 1;

/** The states that show the poster or a message, which full screen would hide. */
const WITHOUT_VIDEO = new Set(["poster", "noSpace", "cannotPlay"]);

/** The states in which the device's own play button, on a headphone or the lock screen, counts as a press on play. */
const PLAYABLE_BY_DEVICE = new Set(["paused", "holderDropped", "noSpace"]);

const FIRST_BYTE = { method: "GET", headers: { Range: "bytes=0-0" } };

/** What the joined video keeps between events. */
interface VideoLink extends AttachVideoOptions {
  listening: AbortController;
  lastState: string;
  /** Counts the loads, so an answer about an earlier load is ignored. */
  loads: number;
  lastFetchFailed: boolean;
  /** How often in a row the video would not open although it is sent. */
  refusals: number;
  /** Fetches tried again without a press since the video last played for a while. */
  retries: number;
  /** Runs out when the video has played for a while; set only while it plays. */
  steadyTimer: ReturnType<typeof setTimeout> | undefined;
  /** Where to go on once the video that was loaded again knows its length. */
  resumeAt: number | undefined;
  /** Runs out when no data came for too long; set only while the video is fetched. */
  dataTimer: ReturnType<typeof setTimeout> | undefined;
  /** The place last seen, by playing or by a jump. A clock that moves on from it plays. */
  clockAt: number;
  /** Runs out when the clock stands still; set only after a jump, or while the clock and not the browser says that the video plays. */
  clockTimer: ReturnType<typeof setTimeout> | undefined;
  /** The clock has not moved since the last jump. */
  isJumpPending: boolean;
  /** The mute last seen on the element or set by this code. A change to another mute is the person's choice. */
  lastMuted: boolean;
}

/** Joins a video element to the player machine. Nothing is fetched before the first play. */
export function attachVideo(options: AttachVideoOptions): AttachedVideo {
  const link: VideoLink = {
    ...options,
    listening: new AbortController(),
    lastState: options.actor.snapshot().path[0],
    loads: 0,
    lastFetchFailed: false,
    refusals: 0,
    retries: 0,
    steadyTimer: undefined,
    resumeAt: undefined,
    dataTimer: undefined,
    clockAt: 0,
    clockTimer: undefined,
    isJumpPending: false,
    lastMuted: options.video.muted,
  };
  const stopWatching = link.actor.on("change", { fn: () => followState(link) });
  listenToVideo(link);
  pauseWhenHidden(link);
  return {
    play: () => pressPlay(link),
    setMuted: (isMuted) => setMuted(link, { isMuted }),
    stopFetching: () => stopFetching(link),
    detach: () => {
      stopWatching();
      detachVideo(link);
    },
  };
}

interface SetMutedOptions {
  isMuted: boolean;
}

function setMuted(link: VideoLink, options: SetMutedOptions): void {
  const { isMuted } = options;
  link.lastMuted = isMuted;
  link.video.muted = isMuted;
}

function pressPlay(link: VideoLink): void {
  link.retries = 0;
  link.actor.send(videoPlayerEvents.playPressed.create());
}

/** Without a source the element drops its connection, so nothing more is fetched. */
function detachVideo(link: VideoLink): void {
  if (link.listening.signal.aborted) {
    return;
  }
  link.listening.abort();
  clearTimeout(link.dataTimer);
  clearTimeout(link.steadyTimer);
  stopWatchingClock(link);
  dropSource(link.video);
}

function stopFetching(link: VideoLink): void {
  // Without a source nothing is on its way.
  if (!link.video.hasAttribute("src")) {
    return;
  }
  // Told first, so the pause and the clock's way back to 0 are not taken for the person's.
  link.actor.send(videoPlayerEvents.pressNeeded.create());
  // Tries and answers of the load that is dropped here no longer count.
  link.loads += 1;
  link.lastFetchFailed = false;
  dropSource(link.video);
}

/** Asked before anything is fetched anew; a no has stopped the video. */
function mayGoOn(link: VideoLink): boolean {
  if (link.mayFetch?.() ?? true) {
    return true;
  }
  stopFetching(link);
  return false;
}

function dropSource(video: HTMLVideoElement): void {
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function listenToVideo(link: VideoLink): void {
  const { signal } = link.listening;
  const listeners: Record<string, () => void> = {
    play: () => playSeen(link),
    playing: () => playingSeen(link),
    waiting: () => waitingSeen(link),
    pause: () => pauseSeen(link),
    timeupdate: () => clockSeen(link),
    // A jump counts from its start: one that never lands is tried again at the place it went to.
    seeking: () => jumpStarted(link),
    seeked: () => jumpSeen(link),
    progress: () => dataSeen(link),
    loadedmetadata: () => opened(link),
    ended: () => link.actor.send(videoPlayerEvents.ended.create()),
    volumechange: () => soundSeen(link),
    error: () => void errorSeen(link),
  };
  for (const [name, listener] of Object.entries(listeners)) {
    link.video.addEventListener(name, listener, { signal });
  }
}

function pauseWhenHidden(link: VideoLink): void {
  const page = link.video.ownerDocument;
  const { signal } = link.listening;
  function hide(): void {
    link.actor.send(videoPlayerEvents.pausePressed.create());
  }
  function hideWithPage(): void {
    if (page.visibilityState === "hidden") {
      hide();
    }
  }
  page.addEventListener("visibilitychange", hideWithPage, { signal });
  page.defaultView?.addEventListener("pagehide", hide, { signal });
}

function followState(link: VideoLink): void {
  const state = link.actor.snapshot().path[0];
  if (state === link.lastState) {
    return;
  }
  link.lastState = state;
  clearTimeout(link.dataTimer);
  clearTimeout(link.steadyTimer);
  stopWatchingClock(link);
  if (state === "fetchingVideo") {
    startFetching(link);
  }
  if (state === "playing") {
    link.steadyTimer = setTimeout(() => {
      link.retries = 0;
    }, STEADY_PLAY_MS);
  }
  // A load without an error may still get data, and would play behind the message.
  if (state === "paused" || state === "noSpace") {
    link.video.pause();
  }
  // The device's own play button would start what was fetched before, behind the message.
  if (state === "nobodyHasIt") {
    dropSource(link.video);
  }
  if (WITHOUT_VIDEO.has(state)) {
    leaveFullScreen(link.video);
  }
}

/** Data that comes after it stopped belongs to a load that still works, so the next try keeps that load. */
function dataSeen(link: VideoLink): void {
  if (link.video.error === null) {
    link.lastFetchFailed = false;
  }
  if (link.lastState === "fetchingVideo") {
    waitForData(link);
  }
}

/** A link can drop without an error, so the time since the last data is measured, never the time since the start. */
function waitForData(link: VideoLink): void {
  clearTimeout(link.dataTimer);
  link.dataTimer = setTimeout(() => {
    if (hasVideoToPlay(link)) {
      waitForData(link);
      return;
    }
    void fetchStopped(link);
  }, NO_DATA_LIMIT_MS);
}

function hasVideoToPlay(link: VideoLink): boolean {
  const { video } = link;
  // During a jump WebKit still reports the readiness of the place it came from.
  if (video.seeking || video.readyState < HAS_VIDEO_TO_PLAY) {
    return false;
  }
  const isStuck = link.isJumpPending && !video.paused && video.currentTime === link.clockAt;
  return !isStuck;
}

function startFetching(link: VideoLink): void {
  waitForData(link);
  if (needsLoad(link)) {
    loadVideo(link);
  }
  if (link.video.paused) {
    link.video.play().catch((error: unknown) => playRefused(link, { error }));
  }
}

function needsLoad(link: VideoLink): boolean {
  return !link.video.hasAttribute("src") || link.video.error !== null || link.lastFetchFailed;
}

/** A load starts at 0, so the place to go on from is kept until the video can jump to it. */
function loadVideo(link: VideoLink): void {
  const { position } = link.actor.snapshot().context;
  link.loads += 1;
  link.lastFetchFailed = false;
  link.resumeAt = position > 0 ? position : undefined;
  link.video.src = link.url;
}

function opened(link: VideoLink): void {
  dataSeen(link);
  link.refusals = 0;
  takeMuteFromElement(link);
  resume(link);
}

/** While it loads, the browser may change the mute without an event, so the mute is read again once the length is known. */
function takeMuteFromElement(link: VideoLink): void {
  const { muted } = link.video;
  const wasMuted = link.lastMuted;
  link.lastMuted = muted;
  if (muted !== wasMuted) {
    link.actor.send(videoPlayerEvents.soundChanged.create({ isOff: muted }));
  }
}

function resume(link: VideoLink): void {
  if (link.resumeAt === undefined) {
    return;
  }
  link.video.currentTime = link.resumeAt;
  link.resumeAt = undefined;
}

interface PlayRefusal {
  error: unknown;
}

/** The browser wants a press first. Other refusals also arrive as an error event, or mean a newer load or pause. */
function playRefused(link: VideoLink, refusal: PlayRefusal): void {
  // A refusal that comes after the video was detached or replaced belongs to a player that is gone.
  if (link.listening.signal.aborted) {
    return;
  }
  const { error } = refusal;
  if (error instanceof DOMException && error.name === "NotAllowedError") {
    followRefusal(link, link.onStartRefused?.() ?? "pause");
  }
}

function followRefusal(link: VideoLink, answer: StartRefusal): void {
  switch (answer) {
    case "tryAgain":
      link.video.play().catch((again: unknown) => playRefused(link, { error: again }));
      return;
    case "backToStart":
      link.actor.send(videoPlayerEvents.startRefused.create());
      // Told first, so this pause is not taken for the person's.
      link.video.pause();
      return;
    case "pause":
      link.actor.send(videoPlayerEvents.pausePressed.create());
  }
}

/** A volume event that leaves the mute as it was is no choice, so a dropped event cannot hide a later one. */
function soundSeen(link: VideoLink): void {
  const { muted } = link.video;
  link.actor.send(videoPlayerEvents.soundChanged.create({ isOff: muted }));
  if (muted === link.lastMuted) {
    return;
  }
  link.lastMuted = muted;
  // Before the length is known the browser may change the mute itself while it loads, so that is no choice.
  if (link.video.readyState >= HAS_LENGTH) {
    link.onSoundChosen?.(muted);
  }
}

/** The device's own controls started the video. */
function playSeen(link: VideoLink): void {
  if (PLAYABLE_BY_DEVICE.has(link.lastState) && !link.video.paused) {
    link.onDevicePlay?.();
    pressPlay(link);
  }
}

/** Without a decoder for the picture some web views play the sound alone, over black, and give no error. */
function playingSeen(link: VideoLink): void {
  if (link.video.videoWidth === 0) {
    link.actor.send(videoPlayerEvents.decodeFailed.create());
    link.video.pause();
    return;
  }
  if (!link.video.paused) {
    stopWatchingClock(link);
    begin(link);
  }
}

/** A load that plays works, so what failed before is over. */
function begin(link: VideoLink): void {
  link.lastFetchFailed = false;
  link.isJumpPending = false;
  link.actor.send(videoPlayerEvents.started.create());
}

/** WebKit says nothing more when the bytes for a jump never come, so the clock tells whether it landed. */
function jumpStarted(link: VideoLink): void {
  jumpSeen(link);
  link.isJumpPending = true;
  if (link.lastState === "playing") {
    watchClock(link);
  }
}

function jumpSeen(link: VideoLink): void {
  link.clockAt = link.video.currentTime;
  sendPosition(link);
}

function clockSeen(link: VideoLink): void {
  const { currentTime, seeking, paused } = link.video;
  const isMoving = !seeking && !paused && currentTime > link.clockAt;
  link.clockAt = currentTime;
  sendPosition(link);
  if (isMoving && link.resumeAt === undefined) {
    clockMoved(link);
  }
}

/** After a jump WebKit on Linux can play on without saying so, and then does not say either when it runs out of video. */
function clockMoved(link: VideoLink): void {
  link.isJumpPending = false;
  const isWaiting = link.lastState === "fetchingVideo" || link.lastState === "holderDropped";
  const isUnsaid = isWaiting && link.video.videoWidth !== 0;
  if (isUnsaid) {
    begin(link);
  }
  if (isUnsaid || link.clockTimer !== undefined) {
    watchClock(link);
  }
}

function watchClock(link: VideoLink): void {
  clearTimeout(link.clockTimer);
  link.clockTimer = setTimeout(() => waitingSeen(link), CLOCK_LIMIT_MS);
}

function stopWatchingClock(link: VideoLink): void {
  clearTimeout(link.clockTimer);
  link.clockTimer = undefined;
}

function waitingSeen(link: VideoLink): void {
  if (link.lastState === "playing") {
    link.actor.send(videoPlayerEvents.stalled.create());
  }
}

/** The element also reports a pause at its end, after an error, and late, when it already plays again. */
function pauseSeen(link: VideoLink): void {
  const { video } = link;
  const isPersonPause = video.paused && !video.ended && video.error === null;
  if (isPersonPause) {
    link.actor.send(videoPlayerEvents.pausePressed.create());
  }
}

function sendPosition(link: VideoLink): void {
  if (link.resumeAt !== undefined || link.video.error !== null) {
    return;
  }
  const seconds = link.video.currentTime;
  link.actor.send(videoPlayerEvents.positionChanged.create({ seconds }));
}

async function errorSeen(link: VideoLink): Promise<void> {
  const code = link.video.error?.code;
  if (code === NETWORK_ERROR) {
    await fetchStopped(link);
  }
  if (code === DECODE_ERROR) {
    link.actor.send(videoPlayerEvents.decodeFailed.create());
  }
  if (code === SOURCE_ERROR) {
    await explainSourceError(link);
  }
}

/** A video that cannot be sent, one without space for it and one that cannot be decoded give the same error; asking for one byte tells them apart. */
async function explainSourceError(link: VideoLink): Promise<void> {
  if (!mayGoOn(link)) {
    return;
  }
  const load = link.loads;
  const answer = await askFirstByte(link);
  if (link.listening.signal.aborted || load !== link.loads) {
    return;
  }
  switch (answer) {
    case "sent":
      refusedThoughSent(link);
      return;
    case "noSpace":
      link.refusals = 0;
      link.actor.send(videoPlayerEvents.noSpaceFound.create());
      return;
    case "notSent":
      fetchFailed(link);
  }
}

/** The video is there to read, so it is opened once more before this device is said not to decode it. */
function refusedThoughSent(link: VideoLink): void {
  link.refusals += 1;
  if (link.refusals >= REFUSALS_TO_GIVE_UP) {
    link.actor.send(videoPlayerEvents.decodeFailed.create());
    return;
  }
  if (link.lastState === "fetchingVideo") {
    startFetching(link);
    return;
  }
  link.actor.send(videoPlayerEvents.stalled.create());
}

type FirstByteAnswer = "sent" | "noSpace" | "notSent";

function askFirstByte(link: VideoLink): Promise<FirstByteAnswer> {
  const { signal } = link.listening;
  return link.fetchPart(link.url, { ...FIRST_BYTE, signal }).then(
    (response) => {
      void response.body?.cancel();
      if (response.status === NO_SPACE_STATUS) {
        return "noSpace";
      }
      return response.ok ? "sent" : "notSent";
    },
    () => "notSent",
  );
}

/** A fetch that stops halfway gives no reason, and Chrome plays what it kept on each new load, so the space is asked about at once. */
async function fetchStopped(link: VideoLink): Promise<void> {
  if (!mayGoOn(link)) {
    return;
  }
  fetchFailed(link);
  const load = link.loads;
  const answer = await askFirstByte(link);
  // Playing again, or new data, clears the failure that this answer is about.
  const isCurrent = !link.listening.signal.aborted && load === link.loads && link.lastFetchFailed;
  if (isCurrent && answer === "noSpace") {
    link.actor.send(videoPlayerEvents.noSpaceFound.create());
  }
}

function fetchFailed(link: VideoLink): void {
  link.lastFetchFailed = true;
  link.refusals = 0;
  link.actor.send(videoPlayerEvents.fetchFailed.create());
  retryLater(link);
}

function retryLater(link: VideoLink): void {
  const wait = RETRY_WAITS_MS[link.retries] ?? LAST_WAIT_MS;
  link.retries += 1;
  const { loads, listening } = link;
  setTimeout(() => {
    // A newer load has its own answer.
    const isCurrent = !listening.signal.aborted && loads === link.loads;
    if (isCurrent && mayGoOn(link)) {
      link.actor.send(videoPlayerEvents.retryDue.create());
    }
  }, wait);
}

function leaveFullScreen(video: PhoneVideo): void {
  const page = video.ownerDocument;
  if (page.fullscreenElement === video) {
    void page.exitFullscreen();
  }
  if (video.webkitDisplayingFullscreen === true) {
    video.webkitExitFullscreen?.();
  }
}
