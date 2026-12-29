---
"@justus/android": patch
"@justus/backend": patch
"@justus/web": patch
"@justus/core": patch
---

[user]: Album invites from someone you blocked no longer show, also when they have a new phone.
[user]: Settings shows which friends need your friend link before your album invites can reach them, as after a move to a new phone.
[user]: Blocking someone who used your friend link turns that link off and makes a new one. Justus says so first.
A friend's ID shows once both are friends: the one shown before Accept was made from the link and never matched.
A friend link takes 100 people and says so when it is full. Accepting a link of somebody you blocked says that you blocked them.
The phone leaves the topic of a friend link seven days after it was turned off. `off` in friend-links.json holds `{ secret, at }`; plain secrets are still read.
The join page cuts the name in a link to 80 characters and leaves out hidden ones.
