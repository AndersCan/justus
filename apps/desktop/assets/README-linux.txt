Justus for Linux

Start it with bin/justus. It needs GTK 3 and WebKitGTK 4.1.
To play videos it also needs the system's H.264 and AAC decoders:

  Ubuntu   sudo apt install libwebkit2gtk-4.1-0 gstreamer1.0-libav
  Fedora   sudo dnf install --allowerasing webkit2gtk4.1 gstreamer1-plugin-libav openh264

Start Justus again afterwards. Videos can be played here, but only added from a phone.

Without a window none of that is needed, so a computer without a screen can save
your phone's albums too:

  bin/justus start    Run Justus until you press Ctrl+C
  bin/justus pair     Add this computer to your phone
  bin/justus status   What this computer has saved, and what is left
  bin/justus help     All commands

Leave start running, and type the others in a second terminal.

Everything it saves is in ~/.local/share/justus, or in $XDG_DATA_HOME/justus
if you set that to a full path. To add the computer to a phone again,
stop Justus and delete that folder. Photos and videos that are only there are gone for good.
