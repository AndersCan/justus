# 5. Videos are shrunk once on the adder's device, checked, and played in ranges

Status: accepted (2026-12-24).

## Context

People want to share videos as well as photos. No server can convert a video, so
the adder's phone and every phone that plays the video carry its full size, and
most people are on mobile data. Phones film in formats that do not play on every
client, and their files hold location, sometimes as a whole GPS track. The code
that adds, moves and removes photos reads each file into memory, which a long
video does not allow.

## Decision

1. **One format.** MP4 with H.264 High up to level 4.1, 8-bit 4:2:0, SDR, square
   pixels, and AAC-LC stereo or no audio track. It is the format most likely to play
   on every client, but not every platform promises it: see "Who can play it" below.
   The Linux app needs the system's GStreamer codec packages. The photo
   record gains `video: {codec, quality, durationMs, width, height}`: `quality` is
   `default` or `high`, the profile the file was checked against, and the size is as
   displayed. It names the codec, so another one can be added later without a
   new layout.
2. **Two profiles in one table.** Picture size, frame rate, bitrates, and size limits
   live in one table in `packages/core`, with a row for the
   default and a row for High. Each call to an encoder carries its row. The numbers
   may still change, so read them there; no host repeats them, and the measurements
   below name the rates they were made at.
   The copy is never larger than the source, whatever the source's codec. When that
   leaves too few bits for the picture, the short side steps down.
   Nor is it larger than the row's rates allow for its length, with five seconds to
   spare for an encoder that settles late. The app and the backend apply the same
   limit, so a copy over it is made again lower instead of being refused. The rate comes down alone while
   the encoder follows it. One that no longer does gets a smaller picture, by as much as it was over.
   High never goes below the default's picture: past that, the default's plan takes over.
3. **A quality switch per video.** Shrinking starts at once with the default. The
   video's progress row has one switch to High, with the size of each choice.
   Switching restarts only that video and is possible until it is added. The video
   goes first in the queue again, so it is checked again and lets photos go before it.
   The choice is never remembered. The switch shows only when the source has more detail than
   the default keeps, the device can encode High, and High is smaller than the
   source and within the limits. When the High copy alone would be over 250 MB, about six
   minutes, the switch is shown turned off and says why. High costs everyone who plays the video about twice
   the data and storage. We offer it because hard scenes such as water look soft at
   the default, and the others in the album have no other copy.
4. **One encoder port.** Each host shrinks a video behind the same port: Media3
   Transformer on Android, AVAssetReader and AVAssetWriter on iOS, WebCodecs with
   Mediabunny in a worker on web and desktop. A source that already fits the
   format and the profile is copied into a new file without encoding it again.
5. **Refuse, never fall back.** If the device cannot read or shrink the video,
   would lose its sound, or has no space, the add fails with that reason before
   anything is shared. The original is never sent.
6. **Clean output, then a validator.** The host builds the file anew from the
   samples of one video track and at most one audio track, so GPS tracks, location
   boxes, device names and footage hidden by a trim do not come along (see the limits below for a copied
   video). A read-only
   validator in `packages/core` then rejects any other codec, extra track, location
   box, HDR transfer, rotation other than a quarter turn, or file over the profile.
   It never rewrites a file.
7. **Range playback.** The poster, a JPEG made from the shrunk file, reaches every
   phone by itself. Video bytes move only for the video someone has open, not for
   its neighbours; decision 8 is the exception. Opening starts it by itself, silent
   until the person has chosen sound. On mobile data, or while the connection is not
   known, a video on another phone waits for a press on play, unless the album may be
   kept on this phone over mobile data (decision 8), this video's size included. Less motion asked for waits too.
   The same rule holds when the phone goes to mobile data later: a video that started
   by itself drops back to its poster, unless someone pressed play or turned its sound on. When the page lets
   go of a video, the backend may fetch on for up to 5 seconds before it stops. A removal
   moves nothing ([ADR 0006](0006-remove-by-list.md)). The backend
   answers HTTP Range requests straight from the drive, behind the same session
   check as photos and with `no-store`. It gets the first block before it answers,
   so a video nobody connected holds gives a 503 instead of a hang. A phone counts
   as holding a video only when it has every block.
8. **Everything, when asked.** A person can have their phone keep everything in one
   album: it then fetches each photo and video by itself, photos first. It is off
   until they turn it on, it is a choice of that phone, and the others are not told.
   It waits for a connection that is not paid for by use, unless they allow mobile
   data, and it stops where playing would: at the size limit and when the phone
   runs out of space. It works while the app is open. The phones say what
   connection they are on (`justus.network`); until one has, nothing is fetched.

## What others can still see

- Someone with only the share key holds ciphertext, but sees how many blocks were
  added and when, so roughly how large an item is. That is true of photos too, but
  a video stands out by its size. We accept this and do not pad.
- The poster, name, length and size sit inside the encrypted drive. The swarm topic
  and the peer messages carry nothing new.
- The date taken stays in the record, as for photos. People in the album see it. So
  does the SHA-256 of the original file, which finds the same video added twice:
  someone who has the original can tell that it was added.
- A video that already fits is copied, not encoded again. Text that another app hid in
  its AAC sound is not looked for on any platform. Text between its picture frames is
  left out on every platform.
- The original stays in the adder's own gallery, location and all. Justus neither
  changes nor deletes it.
- While a video is being shrunk, its temporary files are plain files in app storage,
  protected only by the OS. They are kept out of OS backups and removed when the
  job ends and when the app starts.

## Rejected

- **HEVC or AV1:** smaller, but they do not play on every client.
- **ffmpeg.wasm:** a GPL core, slow, and bound by the browser's memory.
- **Shrinking on the viewer's device:** the full size would cross the network first.
- **Several sizes of each video (HLS):** the adder's phone would store every size.
- **Sending the original when shrinking fails:** it can be huge, may not play, and
  carries its location.
- **A backend that rewrites files:** it would repeat what each host's muxer already
  does, and removing boxes leaves a GPS track's bytes in the file.
- **Fetching the whole video before playing:** a glance would cost all of its data.
- **Fetching videos to every phone by themselves:** the same cost for videos nobody
  opens. A person can choose it for their own phone, album by album (decision 8).

## Consequences

The peer protocol goes up to 7, in the same last change that makes video visible.
Releases before it never write a video entry. After it, a phone on 6 and a phone on 7
list nothing new from each other, photos included, until both are updated. Checked once
with v0.6.0 beside protocol 7: both phones said which one needs the update, the old one
listed neither the new video nor the new photo, and after the update both listed
everything. When both phones held their version number back for six seconds, blocks did
cross first. An old phone that gets a video entry that way, or by going back to v0.6.0 on
storage that has videos, lists it like a photo, with its poster and no length. Opened, it
fetches the whole file, shows the poster with a broken picture's name over it, and never
plays. Its Delete deletes the video for everyone. Moving the album after a removal and
handing it over, both run on v0.6.0, kept the bytes and the `video` field, and after the
update the videos were videos again. That was a 0.3 MB file; a large one was not tried,
and v0.6.0 reads each file into memory to move it. A phone that cannot shrink a
video can still play one. Until a second phone has fetched all of a video, only the
adder's phone can serve it whole. Caption tracks in the source are dropped.

## Measured

- **Size and quality:** see the table below.
- **Playing:** two backends on one computer over a slowed link. The first frame came
  after 413 ms at 10 Mbit/s and 599 ms at 3 Mbit/s; a seek took 1.5 s and 3.1 s. A file
  with its index at the end started after 877 ms at 10 Mbit/s.
- **Sending in a browser:** a 240 MB result took the page from 340 to 341 MB, since the browser
  reads it from disk piece by piece. Read whole first, it would take 811 MB.
- **Memory:** shrinking a 4K video in Chrome without a graphics card took about 950 MB,
  whatever the size of the file.

### What shrinking saves

Seven public clips of 20 seconds, first made into what a phone films, in HEVC without sound: 1080p
at 8 Mbit/s, 4K at 30 frames a second at 23 Mbit/s, and 4K at 60 at 53 Mbit/s. Those rates are the
60, 170 and 400 MB a minute reported for an [iPhone 12 without HDR][rates]; other phones differ.
The default was 720p at 2.5 Mbit/s and High 1080p at 5 Mbit/s.

x264, set up like a phone's encoder, stands in for phones. Chrome is the web app's own encoder on
Linux without a graphics card. Each cell is the size, then the VMAF score against the filmed file
at 1080p and 30 frames a second, where 100 is the same.

| Filmed as | Clip            | Filmed   | Default, x264 | Default, Chrome | High, x264  | High, Chrome |
| --------- | --------------- | -------- | ------------- | --------------- | ----------- | ------------ |
| 1080p30   | Bar scene       | 20.1 MB  | 6.2 MB, 91    | 5.3 MB, 86      | 12.4 MB, 95 | 10.7 MB, 92  |
| 1080p30   | Dancers         | 20.1 MB  | 6.3 MB, 93    | 5.6 MB, 91      | 12.5 MB, 96 | 11.1 MB, 96  |
| 1080p30   | Driving         | 20.5 MB  | 6.6 MB, 78    | 6.2 MB, 71      | 13.0 MB, 89 | 12.4 MB, 84  |
| 1080p30   | Toddler, water  | 18.0 MB  | 6.3 MB, 50    | 6.9 MB, 43      | 12.4 MB, 68 | 13.8 MB, 56  |
| 4K30      | Walking, selfie | 57.4 MB  | 6.5 MB, 66    | 6.2 MB, 52      | 12.9 MB, 79 | 12.2 MB, 63  |
| 4K30      | Night, shaky    | 51.0 MB  | 5.9 MB, 85    | 6.0 MB, 83      | 11.9 MB, 91 | 12.0 MB, 90  |
| 4K30      | Swimming pool   | 58.3 MB  | 6.3 MB, 65    | 6.2 MB, 60      | 12.7 MB, 77 | 12.4 MB, 71  |
| 4K60      | Bar scene       | 136.4 MB | 6.2 MB, 91    | 5.3 MB, 85      | 12.5 MB, 95 | 10.8 MB, 91  |
| 4K60      | Driving         | 131.4 MB | 6.5 MB, 78    | 6.2 MB, 72      | 13.0 MB, 89 | 12.4 MB, 85  |
| 4K60      | Toddler, water  | 115.8 MB | 6.3 MB, 49    | 7.2 MB, 42      | 12.5 MB, 65 | 14.6 MB, 56  |

So the default saves 61 to 74% of a 1080p film, 88 to 89% of 4K30 and 94 to 96% of 4K60; High saves
23 to 47%, 77 to 79% and 87 to 92%.

**What a score of 50 looks like.** In a still of the water clip at the default, the child, the
jets and the large drops are all there. The fine spray is gone, dark areas behind the water turn
into flat patches with visible square edges, and the ground loses its texture. High has fewer
patches, and the fine spray is still missing.

**Limits.** No phone's own encoder has been scored. The clips were already compressed once, so they
are softer than a camera's own picture. A score at 1080p says nothing about detail that only 4K shows.
Chrome on Linux cannot read HEVC, so it got a near-lossless H.264 copy, which was not scored itself.

### Settings tried

At the same bitrate, on the water, driving and bar clips; the bar clip with x264 only. The script
under "Measuring again" does not take these settings, so this table cannot be repeated with it.

| Change                                               | Effect on the score            |
| ---------------------------------------------------- | ------------------------------ |
| Default at 540p instead of 720p                      | -1 to +3                       |
| High at 900p instead of 1080p                        | 0 to +2                        |
| High at 720p instead of 1080p                        | 0 to +4; walking clip +2 to +6 |
| A keyframe every 5 or 10 seconds instead of every 2  | 0 to +1                        |
| Two B-frames (x264 only)                             | 0 to +1                        |
| More room for the rate to swing (x264, default only) | 0                              |

Nothing changed. Most settings gain about a point or nothing, and longer keyframe gaps make seeking
slower. High at 720p is the one that helps in hard scenes: in two stills of the walking clip,
x264 looked the same at both sizes, while Chrome at 1080p showed blocks and smeared grass that 720p
did not. But it gains nothing on the easy bar clip, and Chrome's worst moments on water got worse
(the lowest twentieth of the frames fell from 45 to 36). No phone's encoder has been compared, so
High stays at 1080p.

### What an album takes

An example, not a measurement: 200 photos and 20 videos of 30 seconds.

| Part        | As filmed                                  | Default | High    |
| ----------- | ------------------------------------------ | ------- | ------- |
| 200 photos  | 1.2 GB                                     | 0.24 GB | 0.24 GB |
| 20 videos   | 0.6 GB (1080p30), 1.7 (4K30) or 4.0 (4K60) | 0.19 GB | 0.38 GB |
| Whole album | 1.8 to 5.2 GB                              | 0.43 GB | 0.62 GB |

- A photo is 5.9 MB as taken, and 1.11 MB with a 0.07 MB thumbnail in the album. That is the average
  of 28 public photos from an iPhone 13, an iPhone 14 Pro and a Pixel 6, shrunk with ImageMagick at
  the app's sizes and Android's qualities, not by the app.
- A video runs at its full rate with sound: 9.7 MB at the default and 19.1 MB at High.
- The adder's phone stores all of it. Another phone fetches a video only when someone opens or plays it.

### Measuring again

With an ffmpeg that has libx264, libx265 and libvmaf, and Google Chrome:

```bash
for clip in BarScene Dancers DrivingPOV ToddlerFountain; do
  curl -O "https://media.xiph.org/video/derf/webm/Netflix_${clip}_4096x2160_60fps_10bit_420.webm"
done
for clip in Vlog_2160P-408f Vlog_2160P-1ff6 Sports_2160P-2626; do
  curl -O "https://storage.googleapis.com/ugc-dataset/original_videos_h264/${clip}_crf_10_ss_00_t_20.0.mp4"
done
pnpm exec vp build --config e2e/video-encoder/page/vite.config.ts e2e/video-encoder/page
node scripts/video/video-sizes.ts --chrome=/path/to/chrome Netflix_*.webm
node scripts/video/video-sizes.ts --filmed=4k30 --chrome=/path/to/chrome Vlog_*.mp4 Sports_*.mp4
node scripts/video/video-sizes.ts --filmed=4k60 --chrome=/path/to/chrome Netflix_{BarScene,DrivingPOV,ToddlerFountain}_*.webm
```

The clips are not in this repo. The first four are Netflix Open Content (CC BY-NC-ND 4.0). The other
three are from the YouTube UGC dataset (CC BY 4.0), by Dandys, Deshawn Smith and Albion Swimming.

[rates]: https://ios.gadgethacks.com/how-to/turn-off-hdr-video-recording-your-iphone-12-12-pro-reduce-file-sizes-increase-compatibility-0346557/

## Who can play it

What each maker writes about H.264 High up to level 4.1 with AAC-LC. "Not named" means that the
source speaks of H.264 without a profile, so High is usual there, not promised.

| Client               | What is promised                                                                       | High        | Source                                    |
| -------------------- | -------------------------------------------------------------------------------------- | ----------- | ----------------------------------------- |
| Android 10 and later | H.264 Main 3.1 and Baseline; 1080p30 at 20 Mbit/s when the screen is that high; AAC-LC | Not named   | [Android 10][cdd10] and [16][cdd16] rules |
| iPhone               | H.264 High 4.2, 1080p60, with AAC-LC, already on the iPhone 6                          | Promised    | [iPhone 6 specifications][iphone]         |
| Google Chrome        | H.264 and AAC-LC; plain Chromium has neither                                           | Not named   | [Chromium][chromium]                      |
| Safari               | H.264                                                                                  | Not named   | [Can I use][caniuse]                      |
| Firefox              | H.264 when the system has a codec for it                                               | Not named   | [MDN][mdn]                                |
| macOS and Linux apps | No promise looked up; "Tested where" below says what was tried                         | Not checked | None                                      |

Where High is not named, we count on it being usual. No phone or iPad has been tried yet.

[cdd10]: https://source.android.com/docs/compatibility/10/android-10-cdd
[cdd16]: https://source.android.com/docs/compatibility/16/android-16-cdd#534_h264
[iphone]: https://support.apple.com/en-us/111954
[chromium]: https://www.chromium.org/audio-video/
[caniuse]: https://caniuse.com/mpeg4
[mdn]: https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Formats/Video_codecs

## What each platform makes

At the time of writing. The numbers live in `packages/core/src/video/profiles.ts`.

| Platform        | Encoder                             | Picture            | Sound             |
| --------------- | ----------------------------------- | ------------------ | ----------------- |
| Android         | Media3 Transformer                  | H.264 High, to 4.1 | AAC-LC, 96 kbit/s |
| iOS             | AVAssetReader and AVAssetWriter     | H.264 High, to 4.1 | AAC-LC, 96 kbit/s |
| Web and desktop | WebCodecs with Mediabunny, a worker | H.264 High, to 4.1 | AAC-LC, 96 kbit/s |

| Limit            | Default       | High           |
| ---------------- | ------------- | -------------- |
| Picture          | 1280 x 720    | 1920 x 1080    |
| Frames a second  | 30            | 30             |
| Picture rate     | 2.5 Mbit/s    | 5 Mbit/s       |
| Size of a minute | about 19.5 MB | about 38 MB    |
| Longest video    | over 3 hours  | over 1.5 hours |

A video has no limit on its length, and may take 4 GB: from there not every muxer and player handles
an MP4. A phone without room for a video refuses it by itself, when adding and when playing. From
250 MB up the person who adds it is told what it costs everyone who plays it. Up to 1.2.1 the limits
were 10 minutes and 250 MB, and a phone checks the size against its own version's limit before it
fetches a video: one on 1.2.1 or older lists a larger video but cannot play it until Justus is updated.

- **Slow motion:** no more than 30 frames a second are kept. Android asks Media3 to slow down the
  parts that the phone marked as slow. iOS keeps a part slow when the file's own edit list says so,
  tested with a clip made for it. Browsers refuse a file with such an edit list; one without it plays
  at the speed of its frames. Not tried with a video from a phone's slow-motion camera.
- **Live Photos:** the iOS picker for videos asks for videos only, and Android's does too. A Live
  Photo is added as a photo, without its moving part.
- **Leaving the app while it shrinks:** Android goes on for as long as the system lets it. iOS asks
  for time to finish, which is enough for a short video. When the system stops the work, the video
  starts again from its beginning once the app is in front; after a second stop it ends with a Retry.
- **The picked file on Android** is copied into app storage first. The app may lose its access to
  the original, which may also be in the cloud, or change or be deleted, while High and Retry read
  it again. Some file apps hand over a stream that cannot be read out of order, as the encoder must.
  The cost is free space for the whole original. The copy goes when the video is added, cancelled or
  dismissed, and at the next start if the app was closed.

## Tested where

| Where            | Shrinking                                                                  | Playing                                                     |
| ---------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Chrome on Linux  | In CI, each file checked with ffprobe; no AAC encoder there                | In CI, from a real backend                                  |
| Chrome on macOS  | In CI, run by hand                                                         | In CI, from a real backend, run by hand                     |
| Android          | In CI on an emulator; no phone                                             | In CI on an emulator                                        |
| iOS              | In CI on a simulator, before each release; no phone                        | In CI on a simulator, inside the app, run by hand; no phone |
| Firefox on Linux | In CI, one short video without sound                                       | In CI, from a real backend                                  |
| Safari           | Not tested                                                                 | Not tested                                                  |
| macOS app        | In CI, run by hand; one H.264 video, not picked in the system's file panel | In CI, inside the app, run by hand                          |
| Linux app        | Cannot, see below                                                          | In CI, inside the app                                       |

The Linux app cannot add videos: its web view (WebKitGTK 2.50 and 2.54) has no private file
storage (`navigator.storage`), where the encoder writes its copy. It offers photos only and
says to add videos from a phone. It plays videos once the system has the codecs, and names them
until then. Playwright's WebKit on Linux plays in CI too and also cannot add; it is not Safari,
which decodes with macOS or iOS.

On iOS the test clicks play from inside the app, and WebKit counts that as the person's own press.
A finger on the glass is not tested.

Still to try on real phones: hardware encoders, HDR and Dolby Vision, slow motion, videos
that are only in the cloud, heat and time for a long video, leaving the app during a job,
and an old Android WebView.

The flows are drawn in `apps/web/src/machines/video/`.
