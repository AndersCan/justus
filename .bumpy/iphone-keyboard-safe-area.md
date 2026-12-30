---
"@justus/web": patch
"@justus/android": patch
---

[user]: On an iPhone, the page behind an open sheet stays where it is when the keyboard opens, and nothing of it shows above the keyboard.

The iPhone app counts the keyboard as bottom safe area, so the page needs only `env(safe-area-inset-bottom)`.
