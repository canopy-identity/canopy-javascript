---
"@canopy-io/react": patch
---

`CanopyProvider` no longer turns a failure to go back to the sign-in's page into an unhandled promise rejection. If `history` refuses the address, the page stays where it is and the app goes on. If your `onRedirectCallback` throws, the error reaches the nearest error boundary, as other errors in your app do. `returnTo` is always a path on your app's origin (see `@canopy-io/browser`).
