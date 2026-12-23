/**
 * Plays an album's video in the app's own page, for a test that owns the web view around it.
 *
 * Load it once in the page, then call `videoCheck.step()` until it answers `done <facts>`. It
 * answers `press <x> <y>` where a person must press play, because some web views start sound only
 * after a real touch, and anything else while it waits. Plain JavaScript: Android, iOS and desktop
 * all load this file as it is.
 */
window.videoCheck = (() => {
  /** How far into the video the jump goes. */
  const JUMP_TO = 0.75;
  let jump;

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
    const next = button(/^(Agree|Skip)$/);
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

  /** Asks for bytes near the end, as a player does for a jump. */
  async function askForPart(video) {
    const part = await fetch(video.currentSrc, { headers: { Range: "bytes=1000-1999" } });
    jump.part = `${part.status} ${(await part.arrayBuffer()).byteLength}`;
  }

  /** The page's own picture of the frame: a decoder that fails can leave the frame one flat colour. */
  function coloursIn(video) {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [32, 18];
    const pen = canvas.getContext("2d");
    pen.drawImage(video, 0, 0, 32, 18);
    return new Set(new Uint32Array(pen.getImageData(0, 0, 32, 18).data.buffer)).size;
  }

  /** Chrome counts decoded sound; WebKit lists the tracks; Firefox only says that there is one. */
  const hasSound = (video) =>
    (video.webkitAudioDecodedByteCount ?? 0) > 0 ||
    (video.audioTracks?.length ?? 0) > 0 ||
    video.mozHasAudio === true;

  function follow(video) {
    const { currentTime, duration, videoWidth, videoHeight } = video;
    if (!jump) {
      if (currentTime < 0.3 || video.paused) return `starting at ${currentTime}`;
      const to = duration * JUMP_TO;
      jump = { to, playedFrom: currentTime, wasBuffered: isBuffered(video, to) };
      video.currentTime = to;
      void askForPart(video).catch((error) => (jump.part = String(error)));
      return "jumped";
    }
    const isPast = currentTime > jump.to + 0.2 && !video.seeking;
    if (!isPast || !jump.part) return `after the jump at ${currentTime} of ${duration}`;
    const facts = {
      width: videoWidth,
      height: videoHeight,
      duration,
      at: currentTime,
      colours: coloursIn(video),
      sound: hasSound(video),
      part: jump.part,
      wasBuffered: jump.wasBuffered,
      agent: navigator.userAgent,
    };
    return `done ${JSON.stringify(facts)}`;
  }

  /** One step towards a playing video. */
  function step() {
    const video = document.querySelector("video");
    if (video?.currentSrc) return follow(video);
    const play = document.querySelector("[data-play-video]");
    if (play) {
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

  return { openAlbum, upload, step };
})();
