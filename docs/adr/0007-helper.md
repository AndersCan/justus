# 7. A helper keeps asks and carries signed answers while the Admin's phone is off

Status: accepted (2026-12-27).

## Context

An ask needs the Admin's phone twice: to read the ask, and to give the answer. Both phones
must be on at the same moment, each time. A person who opens a link in the evening waits
until the two happen to meet. Many people have a computer that is on for longer than any phone,
and it is often in the album already.

## Decision

1. **The Admin picks one helper.** It is a Collaborator, or the Admin's own computer
   ([ADR 0009](0009-a-person-has-devices.md), rule 10), and one switch on that person holds
   for every album this phone is Admin of and the helper is a Collaborator in, older ones too. A
   phone follows `help` only from the proven Admin of an album it is in, and the Admin takes asks, and
   word of whose asks are kept, only from the helper they picked. The choice ends with the last album
   the two share. An earlier helper is told that it is over at the next meeting.
2. **An ask goes in as a text the asker signs.** It is what the asker files in their own outbox
   today: the code, the time, their name, and their album drive sealed to the Admin, so the helper
   cannot open it. It also has the asker's X-Wing key, so the Admin can seal the album key to them
   while they are off. The helper takes it only from the asker's own proven connection. It names a
   version of the asker's identity drive that holds the ask, so the Admin's phone can tell a copy where
   the ask is over from one that is older than the ask. Being connected does not tell: when a line is
   cut, both sides can look level for a while.
3. **The Admin's sealing key comes on a card the Admin signs.** The helper shows it to who asks. The
   link names the Admin, so the asker checks who signed it, and links made before this work. The card
   also names the one helper it is for, and the asker takes it from that proven phone only: an ask holds
   the code and the Admin, so whoever could pass a card on would get the link for it.
4. **Answers go out as a letter the Admin signs.** It names the asker's identity, the time of the
   ask, the time of the answer, the asker's album drive and the answer: accepted, declined or link off.
   The newest answer counts, and an asker takes none older than one it has seen. A yes can bring the
   helper's own "in" note, so the asker takes the album from the helper.
   The helper takes in the asker's "in" note from the same letter, so it gives them the album. It
   says it has a yes, and hands it on, only once the letter has its own note and the album's lists and
   the whole keyring as they are now are on it: before that the asker would wait for the Admin's phone
   all the same. With that word it names the versions of the lists and the keyring it has. The Admin's
   phone counts the answer as on its way until the helper names the signature of the newest letter, and
   versions at or past this phone's last write to both: an entry added since would not open. A yes ends
   with a Remove, unless its note is newer than the Remove, and 2 days after the Admin signed it.
5. **Six messages carry it** on `justus/answer/v1`: `help` (Admin to helper: the card and the whole
   set of albums and codes), `cardWanted` (asker to every phone it is connected to but the Admin's), `card` (helper to
   asker), `ask` (asker to helper to Admin), `askers` (helper to Admin) and `letter` (Admin to
   helper to asker). A helper ignores `help` until it has the album, so the Admin's phone sends it again,
   less often each time, until an `askers` names that `help`. No new file on a drive, so the peer
   protocol stays 7. Versions without them drop them.

Each signed text is at most 8 KB. The signed bytes are `justus-card/v1:`, `justus-ask/v1:` or
`justus-letter/v1:` and then the text, so none of them passes as another.

## Consequences

- **Who holds an invite link can see the helper**: its identity, its name and its IP address,
  also when the Admin never answers. Before, a link showed only the Admin's phone. We accept
  this for now. The switch must say it before the Admin turns it on.
- The phones an asker is connected to get the topic of its link with `cardWanted`. They can find the
  helper with it too, and its card tells them who the Admin is.
- The helper learns the link's code, who asks, and what the Admin answered. As a member of the
  album it would learn most of that later anyway.
- The helper cannot let anybody in, change an answer, pretend an ask or swap the sealing key: all
  three texts are signed. It can keep quiet, or say it has a letter when it has not. The asker then
  waits, as without a helper, and the Admin's phone still answers itself.
- An old yes cannot be used again: the asker, the code and the time of the ask must be those of
  the ask that waits.
- **Somebody who was accepted, is not in the album yet, and is then removed while the helper cannot be
  reached can still collect the yes there and get in.** They get what the helper has of the album, until it
  hears of the Remove. We accept this, because a helper that is cut off cannot know of a Remove. The time
  is bounded: the helper hands on no yes 2 days after the Admin signed it, also when it was off in between
  or its disk is full, and takes none in that is older. When the Admin's clock runs ahead, the 2 days count from when the yes
  came to the helper. One that was collected in time stays good.
- When a yes was not collected in time, the ask ends on the helper with it. The asker still waits, and gets
  in when their phone meets the Admin's. Their phone also brings the ask to the helper again. That
  one waits there like a new ask until the Admin's phone is on.
- What a stranger can put on the helper is limited: one ask for each identity and code, 50 for one
  code of one Admin, 100 for one Admin, 200 in all. When a list is full, the
  oldest No or link-off makes way first, and then an unanswered ask through a link the Admin turned off.
  A yes stays for its asker. Beyond that a full list blocks others until asks end: an ask waits at most
  30 days for its answer, a No or a link-off at most 30 days for its asker, and a yes at most 2 days. An
  asker replaces one ask a minute.
  An ask also ends when its asker shows the helper their own "in" note: they are in the album, and their
  word that the ask is over can be lost. So the guests of one link do not fill it.
  The Admin's phone frees places too: `help` names the asks it cannot open, and those of people who are in
  the album already. Who asked through a link that is off gets that as a letter, like a No. The
  Admin's phone does not count that one as on its way: the Admin answered nobody.
- An answer the helper drops, a yes after 2 days and any other after 30, also leaves the count on the
  Admin's phone, although the asker never got it. They hear it from the Admin's phone when the two meet.
  When the helper brings the ask of somebody who is still accepted once more, the Admin's phone signs a
  new yes, with 2 days of its own. After a Remove it signs none, and none for somebody the Admin blocked;
  a yes from before the block can be collected until it ends. It does sign one when the link was turned
  off since: the Admin accepted that person, and turning the link off takes nothing back.
- An album that moves to new drives gets a new link, and its people follow it through the Admin's phone. So
  what a helper kept for the old one ends, also an answer, and the Admin's phone counts it no longer.
- The helper cannot tell whose code it is that an Admin names. It shows the card of every Admin that
  names it, and the asker takes the one of the Admin in its link.
- An asker sends `cardWanted` to every phone it is connected to, since a connection does not tell which
  topic it came from. The message holds no code, but the asker's own identity drive shows the code to
  those phones today already. It asks again every two minutes, since a helper does not say that it is
  full.
- Somebody who takes an ask back while the helper is off still shows as asking, until their phone
  meets the Admin's or 30 days are over. After any cancel the ask can show until a later read of the
  asker's drive.
- Nobody gets an identity drive they did not get before.
- A letter is not sealed. It holds no album key: that stays in the keyring, sealed to the asker.
- An asker on v1.3.0 or older gains nothing: their phone never asks for the card, so it cannot seal
  the ask while the Admin's phone is off.

## Rejected

- The helper serves the Admin's and the asker's identity drives, which prove both without a new
  signature. A phone serves somebody's identity drive to that person only, and a refused drive stays
  closed in both directions, so the rule would have to change on the asker's and the Admin's phone. It
  decides for a whole drive, not for the two files that are needed.
- The answer as a file on the Admin's drive: older versions would stop syncing.
- Signing the code over to the helper, as a handover did (ADR 0003): the helper could then answer.
