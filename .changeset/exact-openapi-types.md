---
"@canopy-io/node": patch
---

The generated API types follow Canopy's documents as now published. The error body's type declares `data`, the optional object some refusals carry (a version mismatch's `current` and `attempted_version`, a plan limit's `dimension` and `limit`), which the API already sent. Whole numbers are declared as integers in the documents and real decimals as doubles; in TypeScript both stay `number`. Nothing a caller writes changes.
