# 10. A friend link holds a secret, not an identity

Status: accepted (2026-12-28). Context: #1893, #199.

## Context

Friends come from albums: you can only add somebody you already share one with. The six words of an
ID cannot be looked up, and a fixed address per person would let anybody who ever had it see when they
are online.

## Decision

1. **A friend link holds a random secret of 32 bytes and the name of who made it**, never their
   identity. A phone has one friend link at a time. Renewing it makes a new secret, and the old link ends.
2. **Both phones meet on a topic made from the secret** (`justus-friend/v1`). The topic does not give the
   secret away. Each proves its identity on the connection, as always, and then that it knows the secret:
   a keyed hash over both identities. Without that proof neither side answers.
3. **Accept makes both friends.** The phone that accepted sends it again at each meeting until it has an
   answer. A decline sends nothing, and the other person is not told.
4. **Friends meet without an album.** The answer to an accept carries a random topic for the two of them,
   which both phones join from then on. So an album invite reaches a friend with whom you share no album.
   Removing a friend ends that topic on this phone.
5. **A link works for everybody who has it, until it is renewed.** Who accepted is shown, with their ID to
   check, and can be removed. Somebody removed is not taken back through the same link.
6. **Four messages on `justus/answer/v1`**: `friendHello` (both ways, the proof), `friendAccept`,
   `friendConfirmed` (with the topic) and `friendLinkOff`. Nothing is written to a drive, so the peer
   protocol stays 8. The link is on the join page, `…/justus/join/#f=…`, so phones that open `justus://join`
   need no change.

## Consequences

- Whoever has the link learns who made it, once both phones are on. It is for people you would give your
  number to, and the sheet says that it can be renewed.
- A friend sees when your phone is on, through the topic of the two of you. So does nobody else.
- Friends from before this have no topic of their own until they meet in an album: the two phones then
  agree on one with the same message.
- Older versions show an invite link they do not understand, and ask for an update.
