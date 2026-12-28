/**
 * Plays an album's video in the app's own page, for a test that owns the web view around it.
 *
 * Load it once in the page, then call `videoCheck.step()` until it answers `done <facts>`. It
 * answers `press <x> <y>` where a person must press play, because some web views start sound only
 * after a real touch, and anything else while it waits. A fault in the playback keeps it from
 * `done`; the last answer then names the fault. Whether the sound was really decoded is in the
 * facts, for the test to judge: `sound` is "heard", "listed only" (there is a track, but the page
 * could not hear it) or "none". The clip must be too large to be fetched before the jump, its
 * picture must change all the time, and its sound must be one tone of 440 Hz. Plain JavaScript:
 * Android, iOS and desktop all load this file as it is.
 */
window.videoCheck = (() => {
  // A video on this device starts by itself without sound. Asked for less motion, it waits for the press that this check makes.
  const matchMedia = window.matchMedia.bind(window);
  window.matchMedia = (query) =>
    matchMedia(query === "(prefers-reduced-motion: reduce)" ? "all" : query);

  /** How far into the video the jump goes. Not a round part, or a clip made of repeats lands on a picture it already had. */
  const JUMP_TO = 0.73;
  /** Of the 32 x 18 points compared, how many must change before it counts as another picture. */
  const CHANGED_POINTS = 10;
  /** The pitch of the clip's sound. */
  const TONE_HZ = 440;
  /** The clip's tone is at about -25 dB, and what a page gets without sound far below -100 dB. */
  const HEARD_DB = -60;
  /** How long the page listens at most, unless told. The shortest clip has ten seconds left after the jump. */
  const LISTEN_LIMIT_MS = 6000;
  let jump;
  /** Made in the press on play, since a web view may let a page listen only after one. */
  let audio;
  let listening;
  /** The poster was found over the video before play, so not finding it later means that it is gone. */
  let wasPosterSeen = false;

  const isShown = (element) => element.getClientRects().length > 0;
  const nameOf = (element) =>
    (element.getAttribute("aria-label") || element.textContent || "").trim();
  const button = (name) =>
    [...document.querySelectorAll("button, wa-button")].find(
      (element) => isShown(element) && name.test(nameOf(element)),
    );
  /** What a person can read: the viewer when it is open, else the page. */
  function pageText() {
    const open = document.querySelector("[role=dialog]") ?? document.body;
    return `${location.pathname} ${open.innerText.slice(0, 600)}`;
  }

  /** Goes through the first screens to a first album; answers "in album" once there. */
  function openAlbum() {
    // "Not now" answers the offer to lock the app, which only a device with a screen lock makes.
    const next = button(/^(Agree|Skip|Not now)$/);
    if (next) {
      next.click();
      return "first screens";
    }
    const field = [...document.querySelectorAll("input")].find(isShown);
    if (location.pathname === "/welcome" && field?.form) {
      field.value = "Summer";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.form.requestSubmit();
      return "typed";
    }
    return location.pathname.startsWith("/albums/") ? "in album" : pageText();
  }

  /** Base64 text, or the bytes of a file too large to pass as text. */
  function bytesOf(file) {
    if (typeof file !== "string") return new Uint8Array(file);
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(file);
    return Uint8Array.from(atob(file), (char) => char.charCodeAt(0));
  }

  /** Sends a finished video to the app's own backend, as the app does after shrinking. */
  async function upload({ video, poster, name }) {
    const [movie, picture] = [bytesOf(video), bytesOf(poster)];
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", movie));
    const query = new URLSearchParams({
      quality: "default",
      name,
      sha256: [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
      size: String(movie.length),
      takenAt: String(Date.now()),
      codec: "h264",
      encoder: "test",
      poster: String(picture.length),
    });
    const answer = await fetch(`/photos/video?${query}`, {
      method: "POST",
      body: new Blob([picture, movie]),
    });
    return `${answer.status} ${await answer.text()}`;
  }

  const isBuffered = (video, seconds) =>
    [...Array(video.buffered.length).keys()].some(
      (at) => video.buffered.start(at) <= seconds && seconds <= video.buffered.end(at),
    );

  /** What a jump that does not land still waits for. */
  function loadOf(video) {
    const parts = [...Array(video.buffered.length).keys()].map(
      (at) => `${Math.floor(video.buffered.start(at))}-${Math.floor(video.buffered.end(at))}`,
    );
    const { seeking, readyState, networkState, paused } = video;
    return JSON.stringify({ seeking, readyState, networkState, paused, parts, part: jump.part });
  }

  /** Asks for bytes near the end, as a player does for a jump. */
  async function askForPart(video) {
    const part = await fetch(video.currentSrc, { headers: { Range: "bytes=1000-1999" } });
    jump.part = `${part.status} ${(await part.arrayBuffer()).byteLength}`;
  }

  /** The page's own small copy of the frame that shows now. */
  function pictureOf(video) {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [32, 18];
    const pen = canvas.getContext("2d");
    pen.drawImage(video, 0, 0, 32, 18);
    return pen.getImageData(0, 0, 32, 18).data;
  }

  /** A decoder that fails can leave the frame one flat colour. */
  function coloursIn(picture) {
    return new Set(new Uint32Array(picture.buffer)).size;
  }

  /** False for two copies of a frozen frame. */
  function isOtherPicture(one, other) {
    const changed = new Set();
    for (const [at, shade] of one.entries()) {
      if (Math.abs(shade - other[at]) > 16) changed.add(at >> 2);
    }
    return changed.size >= CHANGED_POINTS;
  }

  function isPosterShown() {
    return Boolean(document.querySelector("[data-video-frame] img"));
  }

  window.addEventListener(
    "click",
    (event) => {
      if (!event.target.closest("[data-play-video]")) return;
      audio ??= new AudioContext();
      void audio.resume();
      jumpOncePlaying();
    },
    { capture: true },
  );

  /** Chrome counts decoded sound; WebKit lists the tracks; Firefox only says that there is one. */
  function isSoundListed(video) {
    const isDecodedOrListed =
      video.webkitAudioDecodedByteCount > 0 || video.audioTracks?.length > 0;
    return isDecodedOrListed || video.mozHasAudio === true;
  }

  /** From here on the sound goes through a meter to the speaker, and the video must play on. */
  function connectMeter(video) {
    // A context that does not run would hold the video up. A slow computer may need a while to start it.
    const state = audio?.state ?? "no press on play seen";
    if (state !== "running") {
      listening.told = `the page may not listen: ${state}`;
      return;
    }
    listening.meter = new AnalyserNode(audio, { fftSize: 8192, smoothingTimeConstant: 0 });
    const source = audio.createMediaElementSource(video);
    source.connect(listening.meter).connect(audio.destination);
    // The picture must move on from here once more.
    jump.landed = pictureOf(video);
  }

  /** Only the clip's own tone counts: a track that is silent, or decoded to noise, is not heard. */
  function listen(video) {
    const { meter } = listening;
    if (!meter) return connectMeter(video);
    if (listening.isHeard) return;
    const levels = new Float32Array(meter.frequencyBinCount);
    meter.getFloatFrequencyData(levels);
    const top = levels.indexOf(Math.max(...levels));
    const binHz = audio.sampleRate / meter.fftSize;
    const [hz, level] = [Math.round(top * binHz), Math.round(levels[top])];
    listening.isHeard = Math.abs(hz - TONE_HZ) < 2 * binHz && level > HEARD_DB;
    listening.told = `loudest ${hz} Hz at ${level} dB`;
  }

  function soundOf(video) {
    if (listening.isHeard) return "heard";
    return isSoundListed(video) ? "listed only" : "none";
  }

  /** What is wrong with the playback after the jump. Sound and the clock go on over a frozen or covered picture. */
  function faultsOf(video, now) {
    const checks = [
      [video.videoWidth > 0 && video.videoHeight > 0, "the picture has no size"],
      [coloursIn(now) > 1, "the picture is one flat colour"],
      [isOtherPicture(jump.before, now), "the picture is the one from before the jump"],
      [isOtherPicture(jump.landed, now), "the picture stands still after the jump"],
      [wasPosterSeen, "the poster was never found"],
      [!isPosterShown(), "the poster still covers the video"],
      [!jump.wasBuffered, "the jump went to a part that was already fetched"],
    ];
    return checks.filter(([isGood]) => !isGood).map(([, fault]) => fault);
  }

  /** Jumps ahead when the video plays; answers what it still waits for. */
  function jumpIn(video) {
    const { currentTime, duration } = video;
    const now = pictureOf(video);
    const isPlaying = currentTime >= 0.3 && !video.paused && coloursIn(now) > 1;
    if (!isPlaying) return `starting at ${currentTime}, ${coloursIn(now)} colours`;
    const to = duration * JUMP_TO;
    jump = { to, before: now, wasBuffered: isBuffered(video, to) };
    video.currentTime = to;
    void askForPart(video).catch((error) => (jump.part = String(error)));
    return "jumped";
  }

  /** A fast computer fetches the clip in the time between two steps, so the jump does not wait for one. */
  function jumpOncePlaying() {
    if (jump) return;
    const video = document.querySelector("video");
    if (video?.currentSrc) jumpIn(video);
    requestAnimationFrame(jumpOncePlaying);
  }

  function follow(video, listenMs) {
    if (!jump) return jumpIn(video);
    const { currentTime, duration, videoWidth, videoHeight } = video;
    const now = pictureOf(video);
    const isPast = currentTime > jump.to + 0.2 && !video.seeking;
    if (!isPast || !jump.part)
      return `after the jump at ${currentTime} of ${duration}, ${loadOf(video)}`;
    jump.landed ??= now;
    const faults = faultsOf(video, now);
    if (!listening && faults.length === 0) {
      listening = { since: Date.now(), isHeard: false };
      connectMeter(video);
      return "listening";
    }
    if (listening) listen(video);
    const facts = {
      width: videoWidth,
      height: videoHeight,
      duration,
      at: currentTime,
      colours: coloursIn(now),
      sound: listening && soundOf(video),
      hearing: listening?.told,
      part: jump.part,
      wasBuffered: jump.wasBuffered,
      agent: navigator.userAgent,
    };
    const told = JSON.stringify(facts);
    const fault = faults.join(", ");
    if (fault) return `not yet: ${fault} ${told}`;
    const isListening = !listening.isHeard && Date.now() - listening.since < listenMs;
    const verdict = isListening ? "listening" : "done";
    return `${verdict} ${told}`;
  }

  let firstLook;
  /** For a clip too short for a jump: "moving picture", or what is still wrong with what shows. */
  function look() {
    const video = document.querySelector("video");
    const now = pictureOf(video);
    if (video.currentTime < 0.2) return `at ${video.currentTime}`;
    firstLook ??= now;
    const checks = [
      [video.currentTime > 1, "too early to tell"],
      [coloursIn(now) > 8, "the picture has hardly any colours"],
      [isOtherPicture(firstLook, now), "the picture stands still"],
      [!isPosterShown(), "the poster covers the video"],
    ];
    const fault = checks.find(([isGood]) => !isGood);
    return fault ? `${fault[1]}, at ${video.currentTime}` : "moving picture";
  }

  /** What the video element and the screen say, for a press on play that led to nothing. */
  function state() {
    const video = document.querySelector("video");
    if (!video) return `no video element, ${pageText()}`;
    const { paused, readyState, networkState, currentTime, error } = video;
    const fault = error && `${error.code} ${error.message}`;
    const element = { paused, readyState, networkState, currentTime, error: fault };
    return `${JSON.stringify(element)} ${pageText()}`;
  }

  /** One step towards a playing video. A slow computer can ask for more time to hear the sound. */
  function step({ listenMs = LISTEN_LIMIT_MS } = {}) {
    const video = document.querySelector("video");
    if (video?.currentSrc) return follow(video, listenMs);
    const play = document.querySelector("[data-play-video]");
    if (play) {
      wasPosterSeen ||= isPosterShown();
      const { left, top, width, height } = play.getBoundingClientRect();
      return `press ${left + width / 2} ${top + height / 2}`;
    }
    const tile = document.querySelector('[aria-label^="View video "]');
    if (!document.querySelector("[role=dialog]") && tile) {
      tile.click();
      return "opened";
    }
    return pageText();
  }

  return { openAlbum, upload, look, step, state };
})();
