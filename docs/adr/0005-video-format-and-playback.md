# 5. Videos are shrunk once on the adder's device, checked, and played in ranges

Status: proposed (2026-12-22).

## Context

People want to share videos as well as photos. No server can convert a video, so
the adder's phone and every phone that plays the video carry its full size, and
most people are on mobile data. Phones film in formats that do not play on every
client, and their files hold location, sometimes as a whole GPS track. The code
that adds, moves and removes photos reads each file into memory, which a long
video does not allow.

## Decision

1. **One format.** MP4 with H.264 High up to level 4.1, 8-bit 4:2:0, SDR, square
   pixels, and AAC-LC stereo or no audio track. Every client is expected to play
   it. The Linux app needs the system's GStreamer codec packages. The photo
   record gains `video: {codec, quality, durationMs, width, height}`: `quality` is
   `default` or `high`, the profile the file was checked against, and the size is as
   displayed. It names the codec, so another one can be added later without a
   new layout.
2. **Two profiles in one table.** Picture size, frame rate, bitrates, size limits
   and the longest video live in one table in `packages/core`, with a row for the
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
   Switching restarts only that video and is possible until it is added. The choice
   is never remembered. The switch shows only when the source has more detail than
   the default keeps, the device can encode High, and High is smaller than the
   source and within the limits. High costs everyone who plays the video about twice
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
   phone by itself. Video bytes move only after someone presses play. The one
   exception is an album moving to new drives, after a removal or a handover: the
   videos are copied along without anyone pressing play. The backend
   answers HTTP Range requests straight from the drive, behind the same session
   check as photos and with `no-store`. It gets the first block before it answers,
   so a video nobody connected holds gives a 503 instead of a hang. A phone counts
   as holding a video only when it has every block.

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
  opens.

## Consequences

The peer protocol goes up to 7, in the same last change that makes video visible.
Releases before it never write a video entry. After it, a phone on 6 and a phone on 7
list nothing new from each other, photos included, until both are updated. Checked once
with v0.6.0 beside protocol 7: both phones said which one needs the update, the old one
listed neither the new video nor the new photo, and after the update both listed
everything. Not shown: what happens when blocks cross before the versions are compared.
An old phone that does get a video entry lists it like a photo. Album moves and
handover must stream files instead of reading them whole. A phone that cannot shrink a
video can still play one. Until a second phone has fetched all of a video, only the
adder's phone can serve it whole. Caption tracks in the source are dropped.

## Measured

- **Quality:** four 20-second clips, 1080p at 30 frames a second, encoded with x264 as a
  stand-in for a phone's encoder and scored with VMAF at 1080p. 720p at 2.5 Mbit/s
  averaged 78 and 19 MB a minute; 1080p at 5 Mbit/s averaged 87 and 38 MB a minute. The
  gap was large for two clips and about 3 points for the other two. No phone encoder has
  been scored.
- **Playing:** two backends on one computer over a slowed link. The first frame came
  after 413 ms at 10 Mbit/s and 599 ms at 3 Mbit/s; a seek took 1.5 s and 3.1 s. A file
  with its index at the end started after 877 ms at 10 Mbit/s.
- **Memory:** shrinking a 4K video in Chrome without a graphics card took about 950 MB,
  whatever the size of the file.

## Tested where

| Where                | Shrinking                                                   | Playing                    |
| -------------------- | ----------------------------------------------------------- | -------------------------- |
| Chrome on Linux      | In CI, each file checked with ffprobe; no AAC encoder there | In CI, from a real backend |
| Chrome on macOS      | In CI, on `main` or with the `macos-video` label            | Not tested                 |
| Android              | In CI on an emulator; no phone                              | Not tested                 |
| iOS                  | In CI on a simulator, with the `ios-video` label; no phone  | Not tested                 |
| Safari and Firefox   | Not tested                                                  | Not tested                 |
| macOS and Linux apps | Not tested                                                  | Not tested                 |

Still to try on real phones: hardware encoders, HDR and Dolby Vision, slow motion, videos
that are only in the cloud, heat and time for a long video, leaving the app during a job,
and an old Android WebView.

The flows are drawn in `apps/web/src/machines/video/`.
