# 14. A Justus link opens the app when it is installed

Status: accepted (2026-12-31). Context: #2188.

## Context

Every link Justus makes is a web address, `https://anderscan.github.io/justus/join/#…`. A phone that has Justus
still opened the page first, and the person had to tap once more to get to the app.

## Decision

1. **The app claims the join page, and nothing else on the domain.** iPhone does it with an associated domain, Android with a
   verified link. Only `/justus/join` and `/justus/join/` count. The site, its flow pages and previews stay in the browser.
2. **The link does not change.** Links already sent open the app too, and a phone without Justus gets the page. `justus://join` still works.
3. **The proof is two files at the root of the domain**, `/.well-known/apple-app-site-association` and
   `/.well-known/assetlinks.json`. The phones look nowhere else. The root is served by `AndersCan/anderscan.github.com`, not by this
   repo. The files name the team, the bundle and the signing key, all of them public.
4. **The files go live before the app that claims the page.** Before Android 12, a claim that is not proved shows a list of
   apps to choose from instead of the page.
5. **The app checks the address again** before it hands the link to the page (`JustusLinkRule.swift`, `JoinLink.kt`), and
   never logs it: the part after the `#` holds a secret.

## Consequences

- The join page is for people without Justus, and for a computer: the desktop app claims no web link.
- Some apps open links in a browser of their own, and a person can choose the browser for these links. Then the page
  shows as before, with its button to open Justus.
- iPhone and Android ask for the files when the app is installed or updated. A wrong file is noticed only on phones, not by a build.
- Losing the domain, or its root, sends everybody back to the page's button. No link stops working for it.
