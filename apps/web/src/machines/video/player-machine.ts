import { Actor, event, machine, state } from "@mantaq/core";

/**
 * One video open in the viewer. A video on this phone starts by itself, muted; a video on a connected phone does too when this phone may spend the data. Any other waits for a press, and plays with sound.
 * Playing needs a phone that holds the whole video or a phone that has it and
 * is connected; otherwise the viewer waits for that phone or says nobody has it.
 */

/** Why a video cannot play: this app must be updated, or this phone cannot decode it. */
export type CannotPlayReason = "updateApp" | "cannotDecode";

/** What the viewer knows about the video it has open. */
export type VideoPlayerContext = {
  position: number;
  held: boolean;
  holderConnected: boolean;
  /** A fetch failed or stopped, and the video has not played since. It outlasts each new try, so what the viewer says stands still. */
  isSlow: boolean;
  reason: CannotPlayReason | undefined;
  /** The video is muted: by its own start, or by the person. */
  isSoundOff: boolean;
};

/** The facts the viewer starts with: this phone holds the whole video, a holder is connected, this build knows the codec, and this phone can decode it. */
export type VideoPlayerInput = {
  held: boolean;
  holderConnected: boolean;
  codecKnown: boolean;
  canDecode: boolean;
};

/** The person pressed play, or the video starts by itself. */
const playPressed = event("PLAY_PRESSED")();
/** The picture and sound started to run: the browser said so, or its clock moves on. */
const started = event("PLAYBACK_BEGAN")();
/** Playback ran out of fetched video, or jumped to a part that is not fetched yet. Also sent when the clock stands still in a browser that did not say that it plays. */
const stalled = event("STALLED")();
/** A part of the video could not be fetched, or nothing of it arrived for a while, also when a phone that has it seemed connected. */
const fetchFailed = event("FETCH_FAILED")();
/** The wait after a failed fetch is over. */
const retryDue = event("RETRY_DUE")();
/** The person pressed pause, or the player was swiped away, the app went to the background, or the app locked. */
const pausePressed = event("PAUSE_PRESSED")();
/** The play position moved to a new number of seconds, by playing or by a jump. A jump counts from its start, so one that never lands is tried again at the place it went to. Never sent for the reset to 0 when the video is loaded again. */
const positionChanged = event("POSITION_CHANGED")<{ seconds: number }>();
/** The video reached its end. */
const ended = event("ENDED")();
/** The phones that have this video changed; `connected` says whether one of them is connected now. */
const holdersChanged = event("HOLDERS_CHANGED")<{ connected: boolean }>();
/** The rest of the video was fetched, so this phone now holds all of it. */
const wholeVideoArrived = event("WHOLE_VIDEO_ARRIVED")();
/** This phone has too little free space to fetch the video. */
const noSpaceFound = event("NO_SPACE_FOUND")();
/** The sound of the video was turned off or on. */
const soundChanged = event("SOUND_CHANGED")<{ isOff: boolean }>();
/** The phone could not decode the video. */
const decodeFailed = event("DECODE_FAILED")();
/** The browser refused a start by itself: it wants a press first. */
const startRefused = event("START_REFUSED")();
/** The phone went to mobile data, where this video may not be fetched before the person asks for it. */
const pressNeeded = event("PRESS_NEEDED")();

/** The poster with a play button is shown: before the first play, after the end, and when going on needs a press. */
const poster = state("poster")();
/** Play was pressed and the video is being fetched; a spinner shows. */
const fetchingVideo = state("fetchingVideo")();
/** The video is playing. */
const playing = state("playing")();
/** The video is paused at its position. */
const paused = state("paused")();
/** The video cannot be fetched now: the phone that has it dropped and play waits for one to connect, or the fetch failed or stopped and is tried again. */
const holderDropped = state("holderDropped")();
/** Nobody has this video, so there is nothing to wait for; no spinner is shown. */
const nobodyHasIt = state("nobodyHasIt")();
/** This phone has too little free space for the video. Nothing is tried until play is pressed again. */
const noSpace = state("noSpace")();
/** The video cannot play here; the reason says whether the app must be updated or the phone cannot decode it. */
const cannotPlay = state("cannotPlay")();

/** Why the video cannot play from the start, if it cannot: an unknown codec needs an app update and wins over a phone that cannot decode. */
function startingReason(input: VideoPlayerInput): CannotPlayReason | undefined {
  if (!input.codecKnown) return "updateApp";
  if (!input.canDecode) return "cannotDecode";
  return undefined;
}

/** The starting values: nothing played yet, and the reason the video cannot play, if any. */
function startingContext(input: VideoPlayerInput): VideoPlayerContext {
  return {
    position: 0,
    held: input.held,
    holderConnected: input.holderConnected,
    isSlow: false,
    reason: startingReason(input),
    isSoundOff: false,
  };
}

/** One open video in the viewer, drawn before any screen: no fetching, no DOM. */
export const videoPlayerMachine = machine("videoPlayer", {
  create: (given: {
    held?: boolean;
    holderConnected?: boolean;
    codecKnown?: boolean;
    canDecode?: boolean;
  }) => {
    const input: VideoPlayerInput = {
      held: false,
      holderConnected: false,
      codecKnown: true,
      canDecode: true,
      ...given,
    };
    return Actor({
      inputs: [
        playPressed,
        started,
        stalled,
        fetchFailed,
        retryDue,
        pausePressed,
        positionChanged,
        ended,
        holdersChanged,
        wholeVideoArrived,
        noSpaceFound,
        soundChanged,
        decodeFailed,
        startRefused,
        pressNeeded,
      ],
      internal: [],
      outputs: [],
      states: [
        poster,
        fetchingVideo,
        playing,
        paused,
        holderDropped,
        nobodyHasIt,
        noSpace,
        cannotPlay,
      ],
      initial: startingReason(input) === undefined ? poster : cannotPlay,
      context: startingContext(input),
      setup: (m) => {
        for (const at of [
          poster,
          fetchingVideo,
          playing,
          paused,
          holderDropped,
          nobodyHasIt,
          noSpace,
          cannotPlay,
        ]) {
          m.state(at)
            /** The phones that hold the video changed: the connected flag is kept in every state, and the state may follow it. A playing video goes on with what it has fetched. */
            .on(holdersChanged, {
              to: [fetchingVideo, holderDropped, poster],
              handler: (e, options) => {
                const c = options.context.get();
                options.context.set({
                  ...c,
                  holderConnected: e.payload.connected,
                  // A phone that comes back starts afresh.
                  isSlow: c.isSlow && (c.held || c.holderConnected),
                });
                const reachable = c.held || e.payload.connected;
                if (at === fetchingVideo) {
                  return reachable ? {} : { state: holderDropped };
                }
                if (at === holderDropped) {
                  return reachable ? { state: fetchingVideo } : {};
                }
                if (at === nobodyHasIt) {
                  return e.payload.connected ? { state: poster } : {};
                }
                return {};
              },
            })
            /** The sound was turned off or on: the viewer offers it while it is off. */
            .on(soundChanged, {
              to: [],
              handler: (e, options) => {
                options.context.set({ ...options.context.get(), isSoundOff: e.payload.isOff });
                return {};
              },
            })
            /** The whole video arrived: this phone holds it from now on. A waiting viewer fetches it from this phone; nobody-has-it and no-space become the poster. */
            .on(wholeVideoArrived, {
              to: [fetchingVideo, poster],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), held: true, isSlow: false });
                if (at === holderDropped) return { state: fetchingVideo };
                if (at === nobodyHasIt || at === noSpace) return { state: poster };
                return {};
              },
            });
        }
        for (const at of [fetchingVideo, playing, paused, holderDropped]) {
          m.state(at)
            /** The play position moved, by playing or by a jump: play goes on from there after a pause or a wait. */
            .on(positionChanged, {
              to: [],
              handler: (e, options) => {
                options.context.set({ ...options.context.get(), position: e.payload.seconds });
                return {};
              },
            })
            /** The phone could not decode the video. */
            .on(decodeFailed, {
              to: [cannotPlay],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), reason: "cannotDecode" });
                return { state: cannotPlay };
              },
            });
        }
        for (const at of [fetchingVideo, playing, paused, holderDropped]) {
          m.state(at)
            /** The video may not be fetched on without a press: back to the poster, and a press goes on at the kept position. */
            .on(pressNeeded, {
              to: [poster],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), isSlow: false });
                return { state: poster };
              },
            });
        }
        m.state(fetchingVideo)
          /** The browser refused a start by itself: back to the poster from the start, else paused where it was. */
          .on(startRefused, {
            to: [poster, paused],
            handler: (_e, options) => {
              const c = options.context.get();
              if (c.position > 0) return { state: paused };
              options.context.set({ ...c, isSlow: false });
              return { state: poster };
            },
          });
        for (const at of [fetchingVideo, playing, holderDropped]) {
          m.state(at)
            /** The video is paused at its position. */
            .on(pausePressed, {
              to: [paused],
              handler: () => ({ state: paused }),
            });
        }
        for (const at of [fetchingVideo, playing]) {
          m.state(at)
            /** A part could not be fetched: play waits. */
            .on(fetchFailed, {
              to: [holderDropped],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), isSlow: true });
                return { state: holderDropped };
              },
            });
        }
        for (const at of [fetchingVideo, playing, holderDropped]) {
          m.state(at)
            /** There is no space for the video: the tries stop, and the position is kept. */
            .on(noSpaceFound, {
              to: [noSpace],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), isSlow: false });
                return { state: noSpace };
              },
            });
        }
        for (const at of [fetchingVideo, holderDropped]) {
          m.state(at)
            /** The video plays: after a wait, or from a part that was already fetched when a jump went back to it. */
            .on(started, {
              to: [playing],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), isSlow: false });
                return { state: playing };
              },
            });
        }
        for (const at of [playing, paused]) {
          m.state(at)
            /** The video reached its end: back to the poster at the start. A player reports a pause just before its end, so this also counts while paused. */
            .on(ended, {
              to: [poster],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), position: 0 });
                return { state: poster };
              },
            });
        }
        for (const at of [poster, noSpace]) {
          m.state(at)
            /** Play pressed with a source: the video loads. With none, nobody has it and no spinner shows. */
            .on(playPressed, {
              to: [fetchingVideo, nobodyHasIt],
              handler: (_e, options) => {
                const c = options.context.get();
                return c.held || c.holderConnected
                  ? { state: fetchingVideo }
                  : { state: nobodyHasIt };
              },
            });
        }
        m.state(playing)
          /** Nothing is left to play: the next part is fetched, or play waits when no phone with it is connected. */
          .on(stalled, {
            to: [fetchingVideo, holderDropped],
            handler: (_e, options) => {
              const c = options.context.get();
              return { state: c.held || c.holderConnected ? fetchingVideo : holderDropped };
            },
          });
        m.state(paused)
          /** Play pressed again: with a source it loads at the kept position; without one it waits. */
          .on(playPressed, {
            to: [fetchingVideo, holderDropped],
            handler: (_e, options) => {
              const c = options.context.get();
              options.context.set({ ...c, isSlow: false });
              return c.held || c.holderConnected
                ? { state: fetchingVideo }
                : { state: holderDropped };
            },
          });
        m.state(holderDropped)
          /** Play pressed: the fetch is tried again when a phone with the video seems connected. */
          .on(playPressed, {
            to: [fetchingVideo],
            handler: (_e, options) => {
              const c = options.context.get();
              return c.held || c.holderConnected ? { state: fetchingVideo } : {};
            },
          })
          /** Some time after a failed fetch: it is tried again when a phone with the video seems connected. */
          .on(retryDue, {
            to: [fetchingVideo],
            handler: (_e, options) => {
              const c = options.context.get();
              return c.held || c.holderConnected ? { state: fetchingVideo } : {};
            },
          });
      },
    });
  },
});

/** The events the viewer takes, exported so tests and the flow page can send them. */
export const videoPlayerEvents = {
  playPressed,
  started,
  stalled,
  fetchFailed,
  retryDue,
  pausePressed,
  positionChanged,
  ended,
  holdersChanged,
  wholeVideoArrived,
  noSpaceFound,
  soundChanged,
  decodeFailed,
  startRefused,
  pressNeeded,
};
