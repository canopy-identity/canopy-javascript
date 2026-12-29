---
"@canopy-io/nextjs": patch
---

An app registered as an outside app of the Environment keeps its people signed in now that `TokenVerifier` refuses an outside app's token by default: `auth()` reads only tokens the app obtained for itself, so it accepts its own. Nothing changes for any other app.
