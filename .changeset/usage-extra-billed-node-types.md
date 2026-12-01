---
"@canopy-io/node": patch
---

The generated API types follow the deployed API: a usage meter carries `extra_billed` (true for monthly active users on a plan that bills extra users instead of holding them at the limit), and the description of the SSO connection limit `409` says only an Enterprise contract caps them.
