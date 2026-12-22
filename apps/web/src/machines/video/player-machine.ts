import { Actor, event, machine, state } from "@mantaq/core";

/**
 * One video open in the viewer. It never plays by itself, and its sound is on.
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
  reason: CannotPlayReason | undefined;
};

/** The facts the viewer starts with: this phone holds the whole video, a holder is connected, and this phone can decode the codec. */
export type VideoPlayerInput = {
  held: boolean;
  holderConnected: boolean;
  codecKnown: boolean;
};

/** The person pressed play. */
const playPressed = event("PLAY_PRESSED")();
/** The video started to play after fetchingVideo. */
const started = event("playbackBegan")();
/** The person pressed pause. */
const pausePressed = event("PAUSE_PRESSED")();
/** The play position moved to a new number of seconds. */
const positionChanged = event("POSITION_CHANGED")<{ seconds: number }>();
/** The video reached its end. */
const ended = event("ENDED")();
/** The phones that have this video changed; `connected` says whether one of them is connected now. */
const holdersChanged = event("HOLDERS_CHANGED")<{ connected: boolean }>();
/** The rest of the video was fetched, so this phone now holds all of it. */
const wholeVideoArrived = event("WHOLE_VIDEO_ARRIVED")();
/** The player was swiped away, the app went to the background, or the app locked. */
const playerHidden = event("PLAYER_HIDDEN")();
/** The phone could not decode the video. */
const decodeFailed = event("DECODE_FAILED")();

/** Nothing is fetched yet: the poster with a play button is shown. */
const poster = state("poster")();
/** Play was pressed and the video is being fetched; a spinner shows. */
const fetchingVideo = state("fetchingVideo")();
/** The video is playing with sound. */
const playing = state("playing")();
/** The video is paused at its position. */
const paused = state("paused")();
/** The phone that has the video dropped; play waits for one to connect. */
const holderDropped = state("holderDropped")();
/** Nobody has this video, so there is nothing to wait for; no spinner is shown. */
const nobodyHasIt = state("nobodyHasIt")();
/** The video cannot play here; the reason says whether the app must be updated or the phone cannot decode it. */
const cannotPlay = state("cannotPlay")();

/** One open video in the viewer, drawn before any screen: no fetching, no DOM. */
/** The starting values: nothing played yet, and a codec this phone cannot read is the update-the-app case. */
function startingContext(input: VideoPlayerInput): VideoPlayerContext {
  return {
    position: 0,
    held: input.held,
    holderConnected: input.holderConnected,
    reason: input.codecKnown ? undefined : "updateApp",
  };
}

export const videoPlayerMachine = machine("videoPlayer", {
  create: (given: { held?: boolean; holderConnected?: boolean; codecKnown?: boolean }) => {
    const input: VideoPlayerInput = {
      held: false,
      holderConnected: false,
      codecKnown: true,
      ...given,
    };
    return Actor({
      inputs: [
        playPressed,
        started,
        pausePressed,
        positionChanged,
        ended,
        holdersChanged,
        wholeVideoArrived,
        playerHidden,
        decodeFailed,
      ],
      internal: [],
      outputs: [],
      states: [poster, fetchingVideo, playing, paused, holderDropped, nobodyHasIt, cannotPlay],
      initial: input.codecKnown ? poster : cannotPlay,
      context: startingContext(input),
      setup: (m) => {
        for (const at of [
          poster,
          fetchingVideo,
          playing,
          paused,
          holderDropped,
          nobodyHasIt,
          cannotPlay,
        ]) {
          m.state(at)
            /** The phones that hold the video changed: the connected flag is kept in every state, and the state may follow it. */
            .on(holdersChanged, {
              to: [fetchingVideo, holderDropped, poster],
              handler: (e, options) => {
                const c = options.context.get();
                options.context.set({ ...c, holderConnected: e.payload.connected });
                const reachable = c.held || e.payload.connected;
                if (at === fetchingVideo || at === playing) {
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
            /** The whole video arrived: this phone holds it from now on. A holderDropped viewer starts fetchingVideo; nobody-has-it becomes the poster. */
            .on(wholeVideoArrived, {
              to: [fetchingVideo, poster],
              handler: (_e, options) => {
                options.context.set({ ...options.context.get(), held: true });
                if (at === holderDropped) return { state: fetchingVideo };
                if (at === nobodyHasIt) return { state: poster };
                return {};
              },
            });
        }
        m.state(poster)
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
        m.state(fetchingVideo)
          /** The video started playing. */
          .on(started, {
            to: [playing],
            handler: () => ({ state: playing }),
          })
          /** Pause pressed while fetchingVideo: the video is paused at its position. */
          .on(pausePressed, {
            to: [paused],
            handler: () => ({ state: paused }),
          })
          /** The viewer was hidden while fetchingVideo: it pauses. */
          .on(playerHidden, {
            to: [paused],
            handler: () => ({ state: paused }),
          })
          /** The phone could not decode the video while fetchingVideo. */
          .on(decodeFailed, {
            to: [cannotPlay],
            handler: (_e, options) => {
              options.context.set({ ...options.context.get(), reason: "cannotDecode" });
              return { state: cannotPlay };
            },
          });
        m.state(playing)
          /** The play position moved: it is kept for a later pause or resume. */
          .on(positionChanged, {
            to: [],
            handler: (e, options) => {
              options.context.set({ ...options.context.get(), position: e.payload.seconds });
              return {};
            },
          })
          /** Pause pressed: the video is paused at its position. */
          .on(pausePressed, {
            to: [paused],
            handler: () => ({ state: paused }),
          })
          /** The video reached its end: back to the poster at the start. */
          .on(ended, {
            to: [poster],
            handler: (_e, options) => {
              options.context.set({ ...options.context.get(), position: 0 });
              return { state: poster };
            },
          })
          /** The viewer was hidden while playing: it pauses. */
          .on(playerHidden, {
            to: [paused],
            handler: () => ({ state: paused }),
          })
          /** The phone could not decode the video while playing. */
          .on(decodeFailed, {
            to: [cannotPlay],
            handler: (_e, options) => {
              options.context.set({ ...options.context.get(), reason: "cannotDecode" });
              return { state: cannotPlay };
            },
          });
        m.state(paused)
          /** Play pressed again: with a source it loads at the kept position; without one it waits. */
          .on(playPressed, {
            to: [fetchingVideo, holderDropped],
            handler: (_e, options) => {
              const c = options.context.get();
              return c.held || c.holderConnected
                ? { state: fetchingVideo }
                : { state: holderDropped };
            },
          });
        m.state(holderDropped)
          /** Pause pressed while holderDropped: the video is paused at its position. */
          .on(pausePressed, {
            to: [paused],
            handler: () => ({ state: paused }),
          })
          /** The viewer was hidden while holderDropped: it pauses. */
          .on(playerHidden, {
            to: [paused],
            handler: () => ({ state: paused }),
          });
      },
    });
  },
});

/** The events the viewer takes, exported so tests and the flow page can send them. */
export const videoPlayerEvents = {
  playPressed,
  started,
  pausePressed,
  positionChanged,
  ended,
  holdersChanged,
  wholeVideoArrived,
  playerHidden,
  decodeFailed,
};
