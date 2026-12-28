# Roadmap

What we plan to build next, in order. Sizes are rough: S, M or L. The longer direction is in
[`vision.md`](../vision.md).

## Status

**Growing.** Justus is public on the App Store and Google Play, and sharing works. Two things hold it
back: photos move only while two people have it open, and an album whose Admin loses their phone
can't take in new people.

## Vision

A family's shared photos and videos live on their own phones, with no server in the middle. You share
within five minutes of an invite. Once photos start moving, you can leave the app and they finish, as
far as the phone allows. A lost phone never ends an album. You find a photo by who or what is in it,
on the phone alone.

## Now

1. **From an invite to shared photos in five minutes (M).** The invite page links to
   both stores since 23 December 2026. Next: try the whole path with newcomers.

   _Done when:_ the live page links to both stores, and two newcomers share a photo unaided, on real
   phones.

2. **Report and block work on every phone (S).** The iPhone app has them. The Google Play version 0.6.0
   was built before they were merged, so Android needs a newer release. Apple requires them.

   _Done when:_ both store versions have them, reports cross between iPhone and Android, a blocked
   person's photos and requests stay away, and nothing opens before the terms are accepted.

3. **One upgrade, then one look (M).** Move to the new [mantaq](https://github.com/AndersCan/mantaq) and
   [ekrooh](https://github.com/AndersCan/ekrooh) together, then replace Web Awesome with our own shared
   controls. This comes first because features 4–7 change the same screens.

   _Done when:_ two phones share a photo on the new versions, and only the handover sheet still uses Web
   Awesome.

4. **Videos in albums (M).** Merged but switched off; [#1496](https://github.com/AndersCan/justus/pull/1496) turns them on.

   _Done when:_ the store versions play each other's videos, and an outdated phone is told to update.

5. **A transfer that has started finishes after you leave the app (L).** Built in ekrooh, proven here.
   Over WiFi only.
   - Android: a background service or transfer job.
   - iPhone: a short extra time; from iOS 26, a continued task with visible progress.

   _Done when:_ on real phones, 3 photos arrive after going Home at once; on Android and iOS 26 or
   later, 200 arrive with the sending phone locked, and Cancel stops it.

## Next

6. **Save a photo to your own phone (S).**

   _Done when:_ someone else's photo lands full-size in the photo library, on both systems.

7. **New album, same people (M).** Any member can start one, and it replaces Admin handover. We draw two
   designs in mantaq, the maintainer picks one, then we build it. [#1533](https://github.com/AndersCan/justus/pull/1533) is one version that keeps
   handover; it waits for the pick and may be one of the two.

   _Done when:_ with the Admin's phone wiped, the others join the new album in the app, old photos stay,
   albums already handed over still open, and handover and the last of Web Awesome are gone.

8. **Add a friend or your own machine once (L).** You add a friend directly, with no album first. You
   add a machine the same way, with a one-time code it shows. Your machine is yours, not one more
   guest: it saves every album you are in, others get photos from it while your phone is off, and it
   can bring your albums back on a new phone, also as Admin.

   _Done when:_ on real phones, a machine added once saves every album without another tap, two friends
   share an album with no link, and a wiped phone is Admin of its albums again from the machine alone.

## Later

9. **Find photos by person or by words (L).** Faces first, then search.

   _Done when:_ in a 1,000-photo album, tapping a face or typing "beach" finds the right photos in
   airplane mode.

## Not doing

- Quiet catch-up, timed wake-ups or an always-on phone. On a phone, Justus works in the background only
  once a transfer has started.
- A server, a push relay, recovery phrases, albums in the browser or public albums.
- Backup of a phone's whole photo library (your machine saves albums only), chat, editing, AI captions, tracking or payments.
