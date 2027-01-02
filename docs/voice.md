# Voice guide

How justus talks. Read before drafting or changing any text in `apps/web/src/copy/en.json`.
This guide decides wording, not a question to the owner: it records what they rejected and chose. New text is
approved after a cold read against it and a check against the code. When the owner rewrites a text, add the rule it shows.

## What justus is

Private photo sharing for family and friends. One flow: make an album, send an invite link, accept the
people who want to join, add photos and see theirs. Photos go straight from phone to phone. So both phones need
Justus open at the same time, and a photo is only on the phones that have received it. The Admin can choose
a computer in the album that takes join requests while their phone is off, and anyone can add a computer of
their own that saves every album they are in.

Readers: a parent who organises, a grandmother who joined through a link, a friend at a party. They are
on a phone, half looking, and want the photos. They do not know or care how it works.

## Tone

Plain, calm, brief. Like a helpful friend reading over your shoulder: says the one thing you need, then stops.

- Setting: **plain** (not playful, not formal). No jokes, no exclamation marks, no thanks, no apologies.
- Speak to "you". The other person by name; "they" only when the name is unknown.
- Contractions, always: can't, isn't, you're.
- Sentence case everywhere. Full stop on sentences, none on buttons, labels and headings.

## Rules

- **Cut first.** If the screen still works without the line, the line goes. Never explain a control: fix its label.
- One idea per sentence. One sentence per place; a second only when it stops a real mistake.
- No internal terms. Not "drive key", "share key", "registry", "device code". "Peer" only on the Peers page.
- Say what the person can do, not how it works. Bad: "Your key is stored locally." Good: "Only your devices can open these photos."
- No hedging or reassurance. Not "Don't worry", "Something may have gone wrong", "Hopefully". State what happened and what to do next.
- Say a fact once per screen.
- Videos: name both ("photos and videos") only where the line would be wrong or vague without it. Else "what you have", "everything in the album".
- A button says what happens when tapped: "Delete album", not "OK".
- Before something is lost, say what is lost and for whom. Nothing else.
- An error says what did not happen, then the one thing to do: "Couldn't add the photo. Try again."

## One word per thing

Use the word on the left, for that thing only. New words need the owner.

| Say                                       | For                                                                                          | Never                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| album                                     | a set of shared photos                                                                       | folder, gallery, group, collection                             |
| people                                    | everyone in an album; the screen that lists them is **People**                               | members, devices, users; peers only on the Peers page          |
| friend                                    | someone saved under Friends                                                                  | contact                                                        |
| peer                                      | on the **Peers** page only: somebody you share an album with, as the phone yours connects to | node, host, connection                                         |
| Admin                                     | the person who runs the album; use their name when it is known                               | owner, creator, host, "started this album"                     |
| can add photos and videos / can only look | what a person may do; "can look" by the switch for saving                                    | Collaborator, Viewer, role, access, permission                 |
| invite link                               | what you send to let someone join                                                            | invite, share link, code, access code                          |
| friend link                               | what you send to become friends, without an album                                            | invite, friend code                                            |
| join / wants to join                      | what the person does with the link                                                           | ask to join, request, apply, enroll                            |
| accept / decline                          | the Admin's answer                                                                           | approve, let in, put away, reject                              |
| add                                       | put photos or videos into an album                                                           | upload, share, send, sync                                      |
| delete                                    | a photo or an album, gone for everyone                                                       | remove, drop, take back                                        |
| remove                                    | a person, by the Admin                                                                       | kick, delete, drop                                             |
| leave                                     | go out of an album yourself                                                                  | exit, drop off                                                 |
| turn off                                  | an invite link                                                                               | end, take back, revoke, replace                                |
| phone                                     | what Justus runs on                                                                          | device                                                         |
| backup                                    | a computer or phone you added, which saves your albums                                       | server, node, replica, device                                  |
| computer                                  | your own, which saves your albums or takes join requests                                     | helper, relay, server, device                                  |
| connected / not connected                 | whether two phones reach each other now                                                      | online, reachable, nearby, phone off, syncing                  |
| WiFi                                      | wireless internet                                                                            | Wi-Fi, wireless                                                |
| ID                                        | the six words that identify a phone or computer: "Your ID", "Ben's ID"                       | public words, six words (as its name), code, account, password |
| small copy                                | what a phone has before the full photo arrives                                               | preview                                                        |
| Cover photo                               | the photo or video the Admin marks for the album's card                                      | poster, thumbnail, album picture                               |

## Set phrases

The same moment always gets the same words:

- New album (title, tile), Create album (button).
- Invite link: "Copy invite link", "Paste", "Turn off link". A dead one: "This invite link no longer works."
- Both phones: "You both need Justus open."
- The message with an invite link ends "so I can let you in". It is the only text that says "let in"; everywhere else the Admin accepts.
- Waiting: "Waiting for Ada to accept". Answer: "Ada didn't accept."
- Failure: "Couldn't delete the photo. Try again." A video that did not go in: "Not added.", then the reason, then what to do.
- Way out: **Keep** when the other button destroys something, **Cancel** in a form and where nothing is kept ("Block Ben?", "Turn off this link?"), **Close** on a sheet that only shows.
- Coming back after leaving: "To come back you need an invite link from Ada." The link from before still works. After being removed: "a new invite link".
- Copies outside the app: "Copies saved outside Justus stay."

## From the owner's rewrites

- Peers page (2026-12-31): "peer" is allowed there, "as it is the best to explain P2P". The page is there to take away the annoyance and confusion when somebody can't be reached: say where it broke and what helps.
- Store listing (2026-12-12): never "love" ("the people you love" was rejected). Say what it means for the person, concretely: "Direct from your phone to theirs. No server in the middle that can look at your photos." beat "No server keeps a copy."
- Store images: the first three are a drawn scene that says what Justus is for, not screenshots; screenshots alone give no context.
- Originals (2026-12-30): name what goes along, not a hint at it: "Originals include their metadata, such as location, date taken, and other fields your camera adds." replaced "which can show where they were taken". "Metadata" is fine when examples follow it.
- Store listing (2026-12-31): never "just" in store text, it reads as the app's name. "Just a name." and "Just share full-size photos." were rejected. Say "full quality", not "full-size": "Share photos in full quality with family and friends." beat "Just share full-size photos."
- Store listing (2026-12-31): no sentimental scenes; say what the app does. "Grandma gets the birthday photos too" was rejected. "No account. No sign-up." beat it. "Albums are invite only" beat "You decide who gets in".
- Store graphic (2027-01-01): the first words say what the app is for, not how it works. "Your phones are the servers" was rejected: somebody new wants a photo sharing app and doesn't know what that means.
- Store listing (2027-01-01): it is an ad, there to make somebody install, "not a wordy goop that explains everything". Open with what other photo apps charge for or lack: unlimited, no sign-up, no ads. A caption is at most five words and a short line. The description is one short line per benefit, then the one catch. The rest belongs in the help pages. "HDR", "server" and "no cloud" say nothing to somebody new. Pictures show photos and faces, never a menu or a settings page.
- Store listing (2027-01-01): "No sign-up" beat "No account": people do have a name and an ID, there is nothing to create.
