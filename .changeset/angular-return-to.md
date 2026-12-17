---
"@canopy-io/angular": patch
---

`provideCanopy` no longer stops the app starting when the page the sign-in began on cannot be put in the address bar: the page stays where it is and bootstrap goes on. `returnTo` is always a path on your app's origin (see `@canopy-io/browser`).
