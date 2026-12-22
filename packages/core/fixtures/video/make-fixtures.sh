#!/bin/sh
# Builds the MP4/MOV test fixtures in this folder. Usage: make-fixtures.sh /path/to/ffmpeg
set -eu
FF=${1:?usage: make-fixtures.sh /path/to/ffmpeg}
DIR=$(cd "$(dirname "$0")" && pwd)
cd "$DIR"

# Reproducible output: no encoder tag, no source metadata, single thread.
BE="-fflags +bitexact -flags:v +bitexact -flags:a +bitexact -map_metadata -1 -threads 1"
# Sources: 320x180, 30 fps, 2.5 s (IDRs at 0 s and 2 s), 48 kHz sine.
SV="-f lavfi -i testsrc=size=160x90:rate=30:duration=2.5"
SA="-f lavfi -i sine=frequency=440:sample_rate=48000:duration=2.5"
# Baseline video: H.264 at level 4.1, 30 fps, keyframe every 60 frames (2 s).
VB="-c:v libx264 -level:v 4.1 -r 30 -g 60 -keyint_min 60 -sc_threshold 0 -crf 40 -preset slow"
# Baseline audio: AAC-LC stereo.
AB="-c:a aac -profile:a aac_low -ac 2 -ar 48000 -b:a 24k"
# The 3gp flavour of the MP4 writer adds no udta box; the isom brand makes it a plain MP4.
MP4="-f 3gp -brand isom"
RUN="-hide_banner -loglevel error -nostdin -y"

# clean baseline: H.264 High 8-bit yuv420p, AAC-LC stereo, moov first.
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p $AB $BE -movflags +faststart $MP4 clean.mp4

# same as clean but moov written after mdat (no faststart).
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p $AB $BE $MP4 moov-last.mp4

# video only, no audio track.
"$FF" $RUN $SV $VB -profile:v high -pix_fmt yuv420p $BE -movflags +faststart $MP4 silent.mp4

# clean stream copy with display matrix turning the picture 90 degrees clockwise on input.
"$FF" $RUN -display_rotation 270 -i clean.mp4 -c copy $BE -movflags +faststart $MP4 rotated-90.mp4

# clean stream copy with display matrix turning the picture 180 degrees on input.
"$FF" $RUN -display_rotation 180 -i clean.mp4 -c copy $BE -movflags +faststart $MP4 rotated-180.mp4

# clean stream copy with display matrix turning the picture 270 degrees clockwise on input.
"$FF" $RUN -display_rotation 90 -i clean.mp4 -c copy $BE -movflags +faststart $MP4 rotated-270.mp4

# 10-bit H.264 High 10 (yuv420p10le).
"$FF" $RUN $SV $SA $VB -profile:v high10 -pix_fmt yuv420p10le $AB $BE -movflags +faststart $MP4 ten-bit.mp4

# HEVC (libx265) with hvc1 sample entry tag, no sound.
"$FF" $RUN $SV -c:v libx265 -preset medium -crf 30 -r 30 -g 60 -keyint_min 60 -x265-params log-level=error:scenecut=0 -pix_fmt yuv420p -tag:v hvc1 $BE -movflags +faststart -f mov -brand isom hevc.mp4

# 8-bit H.264 High tagged BT.2020 primaries, SMPTE 2084 (PQ) transfer, BT.2020 non-constant matrix.
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p -x264-params colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc $AB $BE -movflags +faststart $MP4 hdr-tagged.mp4

# clean plus udta/©xyz location atom in moov/udta.
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p $AB -map_metadata -1 -metadata "location=+59.9139+010.7522/" -fflags +bitexact -flags:v +bitexact -flags:a +bitexact -threads 1 -movflags +faststart udta-location.mp4

# clean plus a third data track (gpmd sample entry) built from a zero-filled raw file.
head -c 256 /dev/zero > gps.raw
# The mp4 writer refuses a gpmd track; the mov writer accepts it, and the brand option makes it say isom.
"$FF" $RUN -i clean.mp4 -f data -i gps.raw -map 0 -map 1 -c copy -tag:d gpmd -strict unofficial $BE -f mov -brand isom -movflags +faststart gps-track.mp4
rm -f gps.raw

# stream copy from 1.0 s (mid-GOP, GOP 0-2 s) for 0.8 s; edit list hides the pre-roll.
"$FF" $RUN -ss 1.0 -i clean.mp4 -t 0.8 -c copy $BE -movflags +faststart $MP4 trimmed.mp4

# fragmented MP4: empty moov, fragment on each keyframe.
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p $AB $BE -movflags +frag_keyframe+empty_moov $MP4 fragmented.mp4

# 60 fps, keyframe every 2 s (120 frames).
"$FF" $RUN -f lavfi -i testsrc=size=160x90:rate=60:duration=2.5 $SA -c:v libx264 -level:v 4.1 -r 60 -g 120 -keyint_min 120 -sc_threshold 0 -crf 40 -preset slow -profile:v high -pix_fmt yuv420p $AB $BE -movflags +faststart $MP4 sixty-fps.mp4

# AAC-LC mono audio track.
"$FF" $RUN $SV -f lavfi -i sine=frequency=440:sample_rate=48000:duration=2.5 $VB -profile:v high -pix_fmt yuv420p -c:a aac -profile:a aac_low -ac 1 -ar 48000 -b:a 48k $BE -movflags +faststart $MP4 mono.mp4

# 1920x1080 video at 1 fps, one frame (1 s), single IDR, no audio.
"$FF" $RUN -f lavfi -i testsrc2=size=1920x1080:rate=1:duration=1 -c:v libx264 -level:v 4.1 -r 1 -g 100 -keyint_min 100 -sc_threshold 0 -crf 40 -preset veryfast -profile:v high -pix_fmt yuv420p $BE -movflags +faststart $MP4 too-tall.mp4

# same clip as clean, QuickTime (.mov) container.
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p $AB $BE -f mov quicktime.mov

# 12 s, one keyframe only (GOP longer than the clip), video only, kept small.
"$FF" $RUN -f lavfi -i color=c=0x808080:size=320x180:rate=30:duration=12 -c:v libx264 -level:v 4.1 -r 30 -g 1000 -keyint_min 1000 -sc_threshold 0 -crf 48 -preset slow -profile:v high -pix_fmt yuv420p -an $BE -movflags +faststart $MP4 long-gap.mp4

# H.264 Main profile (8-bit), keyframe every 2 s.
"$FF" $RUN $SV $SA $VB -profile:v main -pix_fmt yuv420p $AB $BE -movflags +faststart $MP4 main-profile.mp4

# H.264 Constrained Baseline, keyframe every 2 s.
"$FF" $RUN $SV $SA $VB -profile:v baseline -pix_fmt yuv420p $AB $BE -movflags +faststart $MP4 constrained-baseline.mp4

# Uneven frame times as from a phone: 20 fps, 60 fps from 1.0 s to 1.4 s, each up to 3 ms early or late. No sound.
VFR="select='if(between(t,1,1.4),1,not(mod(n,3)))',setpts='PTS+0.003*sin(N*N)/TB'"
"$FF" $RUN -f lavfi -i testsrc=size=160x90:rate=60:duration=2.5,settb=1/90000 -vf "$VFR" -fps_mode vfr -enc_time_base 1/90000 -c:v libx264 -level:v 4.1 -g 60 -keyint_min 60 -sc_threshold 0 -crf 40 -preset slow -profile:v high -pix_fmt yuv420p $BE -video_track_timescale 90000 -movflags +faststart $MP4 variable-rate.mp4

# first 60% of moov-last.mp4 by bytes: moov atom is cut off.
SIZE=$(wc -c < moov-last.mp4)
head -c $((SIZE * 60 / 100)) moov-last.mp4 > truncated.mp4

# clean with sample aspect ratio 4/3 (non-square pixels).
"$FF" $RUN $SV $SA $VB -profile:v high -pix_fmt yuv420p -vf setsar=4/3 $AB $BE -movflags +faststart $MP4 not-square.mp4
