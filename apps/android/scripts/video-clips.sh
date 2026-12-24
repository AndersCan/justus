#!/usr/bin/env bash
# Makes the small clips the Android video tests read. Needs ffmpeg 6 or newer
# (-display_rotation as an input option).
#
# Usage: video-clips.sh <out dir>
set -euo pipefail

out="${1:?usage: video-clips.sh <out dir>}"
mkdir -p "$out"
cd "$out"

ff() { ffmpeg -hide_banner -loglevel error -nostdin -y "$@"; }

# Defaults: H.264 yuv420p, 30 fps, AAC mono tone.
ENC_V=(-c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 28 -g 30 -r 30)
ENC_A=(-c:a aac -ac 1 -b:a 96k)

# Four quarters as stored: red top-left, green top-right, blue bottom-left,
# white bottom-right.
ff -f lavfi -i "color=c=red:s=320x180:r=30:d=2" \
   -f lavfi -i "color=c=green:s=320x180:r=30:d=2" \
   -f lavfi -i "color=c=blue:s=320x180:r=30:d=2" \
   -f lavfi -i "color=c=white:s=320x180:r=30:d=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
   -filter_complex "[0:v][1:v]hstack[t];[2:v][3:v]hstack[b];[t][b]vstack[v]" \
   -map "[v]" -map 4:a "${ENC_V[@]}" "${ENC_A[@]}" corners-0.mp4

# Same pixels; only the display matrix changes, so stream copy is enough.
for deg in 90 180 270; do
  ff -display_rotation "$deg" -i corners-0.mp4 -c copy "corners-$deg.mp4"
done

ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" \
   "${ENC_V[@]}" -an silent.mp4

ff -f lavfi -i "testsrc2=size=1280x720:rate=60:duration=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
   -map 0:v -map 1:a -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 28 \
   -g 60 -r 60 "${ENC_A[@]}" fps60.mp4

ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
   -map 0:v -map 1:a "${ENC_V[@]}" \
   -c:a aac -ch_layout 5.1 -b:a 384k surround.mp4

# One keyframe at 0, so the cut below writes an edit list instead of
# re-encoding. Red for 1 s, then green for 2 s.
ff -f lavfi -i "color=c=red:s=640x360:r=30:d=1" \
   -f lavfi -i "color=c=green:s=640x360:r=30:d=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=3" \
   -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0[v]" -map "[v]" -map 2:a \
   -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 28 -r 30 \
   -g 1000 -keyint_min 1000 -sc_threshold 0 "${ENC_A[@]}" .trim-src.mp4
ff -ss 1 -i .trim-src.mp4 -c copy trimmed.mp4
rm -f .trim-src.mp4

# Location, model and title tags; a timed text track; a second audio track.
printf '1\n00:00:00,000 --> 00:00:02,000\nGPS-MARKER-59.9139\n' > .tagged.srt
ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
   -f lavfi -i "sine=frequency=660:sample_rate=48000:duration=2" \
   -i .tagged.srt \
   -map 0:v -map 1:a -map 2:a -map 3:s \
   -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 28 -g 30 -r 30 \
   -c:a aac -ac 1 -b:a 96k -c:s mov_text \
   -metadata location="+59.9139+10.7522/" \
   -metadata model="Justus Test Model" \
   -metadata title="Tagged test clip" \
   -movflags use_metadata_tags -metadata com.apple.quicktime.model=TestPhone-7 \
   tagged.mp4
rm -f .tagged.srt

# HEVC Main10 with BT.2020 / ARIB STD-B67 tags. Tags only; no HDR mapping.
ff -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
   -map 0:v -map 1:a -vf "format=yuv420p10le" \
   -c:v libx265 -pix_fmt yuv420p10le -profile:v main10 -preset veryfast \
   -crf 26 -g 30 -tag:v hvc1 \
   -x265-params "colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc" \
   -colorspace bt2020nc -color_primaries bt2020 -color_trc arib-std-b67 \
   -color_range tv "${ENC_A[@]}" hdr-hlg.mp4

# moov is written last (no +faststart) on purpose.
ff -f lavfi -i "testsrc2=size=3840x2160:rate=30:duration=2" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=2" \
   -map 0:v -map 1:a -c:v libx264 -pix_fmt yuv420p -preset ultrafast -crf 42 \
   -g 30 -r 30 "${ENC_A[@]}" big-4k.mp4

# Detailed moving content at about 20 Mbit/s for the size budget.
ff -f lavfi -i "testsrc2=size=1920x1080:rate=30:duration=12" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=12" \
   -map 0:v -map 1:a -vf "noise=alls=25:allf=t" \
   -c:v libx264 -pix_fmt yuv420p -preset veryfast -b:v 20M -maxrate 20M \
   -bufsize 40M -g 30 -r 30 "${ENC_A[@]}" noise.mp4

# Long and detailed, so the shrunk video has parts that a player has not fetched when it starts.
ff -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=40" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=40" \
   -map 0:v -map 1:a -vf "noise=alls=25:allf=t" \
   -c:v libx264 -pix_fmt yuv420p -preset veryfast -b:v 8M -maxrate 8M \
   -bufsize 16M -g 30 -r 30 "${ENC_A[@]}" long.mp4

# Text stored inside the frames, beside the picture.
ff -i corners-0.mp4 -c copy \
   -bsf:v "h264_metadata=sei_user_data=086f3693-b7b3-4f2c-9653-21492feee5b8+GPS-MARKER-59.9139" \
   frame-text.mp4

# Two red frames, then green, cut like trimmed.mp4: less than 0.1 s is hidden.
ff -f lavfi -i "color=c=red:s=640x360:r=30:d=0.0666" \
   -f lavfi -i "color=c=green:s=640x360:r=30:d=2" \
   -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0[v]" -map "[v]" \
   -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 28 -r 30 -bf 0 \
   -g 1000 -keyint_min 1000 -sc_threshold 0 .short-src.mp4
ff -ss 0.066666 -i .short-src.mp4 -c copy short-trim.mp4
rm -f .short-src.mp4

# Reordered frames. Black and silent, then white with a tone from exactly 1 s.
ff -f lavfi -i "color=c=black:s=640x360:r=30:d=1" \
   -f lavfi -i "color=c=white:s=640x360:r=30:d=1" \
   -f lavfi -i "aevalsrc='if(gte(t,1),0.5*sin(880*PI*t),0)':s=48000:d=2" \
   -filter_complex "[0:v][1:v]concat=n=2:v=1:a=0[v]" -map "[v]" -map 2:a \
   -c:v libx264 -pix_fmt yuv420p -preset veryfast -crf 20 -r 30 -g 30 \
   -bf 3 -x264-params b-adapt=0:scenecut=0 "${ENC_A[@]}" reordered.mp4

# As a website or another app sends it: the index comes first, so a cut file still opens.
ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=10" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=10" \
   -map 0:v -map 1:a "${ENC_V[@]}" "${ENC_A[@]}" -movflags +faststart index-first.mp4
ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=10" \
   -f lavfi -i "sine=frequency=440:sample_rate=48000:duration=7" \
   -map 0:v -map 1:a "${ENC_V[@]}" "${ENC_A[@]}" short-sound.mp4

# A screen recording gets no new frames while nothing moves, so its last one stays long.
ff -f lavfi -i "testsrc2=size=640x360:rate=30:duration=2" "${ENC_V[@]}" .still-src.mp4
ff -i .still-src.mp4 -c copy \
   -bsf:v 'setts=duration=if(eq(N\,59)\,3/TB\,DURATION)' still-end.mp4
rm -f .still-src.mp4

# A timed metadata track with places in it, as action cameras write.
printf 'GPS-MARKER-59.9139' > .places.raw
ff -i corners-0.mp4 -f data -i .places.raw -map 0 -map 1 -c copy \
   -tag:d gpmd -strict unofficial -f mov gps-track.mp4
rm -f .places.raw

ls -l
