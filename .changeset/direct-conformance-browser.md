---
"@canopy-io/browser": patch
---

The Direct API client (`createCanopyDirectClient`) is now tested against every case Canopy publishes for a browser sign-in form at `https://canopy-io.com/conformance/direct.json`: password, emailed code, passkey and single sign-on sign-ins, second factors and their enrolment, profile completion, sign-up and email verification, password resets, invitations, organization switches, refreshes, sign-out and the public configuration reads. Each case checks the requests the client sends and what it reports from the API's recorded answers. The cases found one gap, signing out everywhere sent without credentials, which this release fixes; nothing a caller writes or receives changes.
