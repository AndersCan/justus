set -x
cd /repo
dnf -q -y install --disablerepo=fedora-cisco-openh264 nodejs xorg-x11-server-Xvfb xdotool gtk3 webkit2gtk4.1 libatomic ffmpeg-free \
  gstreamer1-plugin-libav gstreamer1-plugin-openh264 gstreamer1-plugins-bad-free gstreamer1-plugins-good gstreamer1-plugins-ugly-free pipewire-gstreamer 2>&1 | tail -3
node --version; rpm -qa | grep -iE "openh264|webkit2gtk|plugin-libav"
mkdir -p /wrap; cat > /wrap/ffmpeg <<'W'
#!/bin/bash
out="${@: -1}"; name=$(basename "$out")
case "$name" in ten-seconds.mp4|full-hd.mp4) cp "/repo/tmp-try/$name" "$out";; *) exec /usr/bin/ffmpeg "$@";; esac
W
chmod +x /wrap/ffmpeg; export FFMPEG_DIR=/wrap
Xvfb :9 -screen 0 1280x1024x24 & export DISPLAY=:9; sleep 2
try() { echo "### $1"; for c in plays add; do node apps/desktop/scripts/play-video.ts $c 2>&1 | grep -vE "dbind|MESA" | cut -c1-900; cp test-results/desktop-video/$c.png "test-results/desktop-video/$1-$c.png"; done; }
try fedora-stub
dnf -q -y install --allowerasing openh264 2>&1 | tail -2; rpm -qa | grep openh264; rm -rf ~/.cache/gstreamer-1.0
try fedora-real
