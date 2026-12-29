# 10. A friend link holds a secret, not an identity

Status: accepted (2026-12-28). Context: #1893, #199.

## Context

Friends come from albums: you can only add somebody you already share one with. The six words of an
ID cannot be looked up, and a fixed address per person would let anybody who ever had it see when they
are online.

## Decision

1. **A friend link holds three things**: a random secret of 32 bytes, the name of who made it, and a
   fingerprint, which is a hash of the secret and the maker's identity. The identity itself is not in
   it, so the ID of who made it shows once the two are friends, and not before. A phone has one friend link at a time. Renewing it makes a new secret, and the old link ends.
2. **Both phones meet on a topic made from the secret** (`justus-friend/v1`). The topic does not give the
   secret away. Each proves its identity on the connection, as always. The phone that opened the link then finds
   who made it by the fingerprint, and sends its accept to nobody else, so somebody else with the link cannot
   answer in the maker's place.
3. **Every message carries a proof**: a hash over the secret, the sender and the receiver in that order. It
   shows that the sender has the link, and cannot be passed on or sent back.
4. **Accept makes both friends.** It is sent again until the other phone answers. A decline sends nothing, and
   the other person is not told. It goes only to a phone that has proved who it is.
   Opening the link of a friend this phone already meets asks nothing. The accept goes out all the same, in case they
   removed this person, and the page does not show that it waits.
5. **Friends meet without an album.** The answer carries a random topic for the two of them, which both phones
   are on from then on. It is hashed before use, so the other phone cannot pick a topic that means something else here. So an album invite reaches a friend with whom you share no album. Two people who
   open each other's links at once each name a topic, and keep both. Removing a friend ends them.
6. **A phone stays on the topics of the links turned off in the last 7 days, at most 20**, to say that they are off.
   Blocking somebody who came by the working link makes a new one, and the phone leaves the old topic at once. A friend who comes by one gets their topic all the same.
   If the maker's phone never comes back, or left the topic by then, an accept waits until the person takes it back.
7. **A link works for everybody who has it, until it is renewed.** Who accepted is shown, with their ID to
   check, and can be removed. Somebody removed is not taken back through the same link, and hears what everybody hears who
   opens a link that is off. That goes for every phone known to be theirs, and for somebody blocked.
   One link lets in 100 people, and none are added past 500 friends: whoever comes after hears that the
   link is off, and the maker reads why at the link.
8. **Three messages on `justus/answer/v1`**: `friendAccept`, `friendConfirmed` (with the topic) and
   `friendLinkOff`. Nothing is written to a drive, so the peer protocol stays 8. The link is on the join page,
   so phones that open `justus://join` need no change.

## Consequences

- Whoever has the link learns who made it, once both phones are on. It is for people you would give
  your number to.
- Somebody removed who installs Justus anew has a new identity, and gets in through the same link. Renewing the
  link is the answer to that.
- People who open the same link are on its topic together while they wait. Each learns the other's identity and
  IP address, and that they have the link.
- A friend can tell when your phone is on, through the topic of the two of you. Whoever has your working
  link, or one turned off under 7 days ago, can tell too. Blocking somebody who came by it makes a new link.
- Friends from before this have no topic of their own. They meet through their albums, as today, until one of them opens
  the other's link.
- Older versions show a friend link as an invite they do not understand.
