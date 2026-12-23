Justus for Linux

Start it with bin/justus. It needs GTK 3 and WebKitGTK 4.1.
To play videos it also needs the system's H.264 and AAC decoders:

  Ubuntu   sudo apt install libwebkit2gtk-4.1-0 gstreamer1.0-libav
  Fedora   sudo dnf install --allowerasing webkit2gtk4.1 gstreamer1-plugin-libav openh264

Start Justus again afterwards. Videos can be played here, but only added from a phone.
