---
"@canopy-io/nextjs": patch
---

`switchOrganization(id)` on a Direct API client with `session: "server"` works through the proxy, where it was answered `404`. The proxy sends the session's refresh token with it and reads the answer as a sign-in's: the new session replaces the one in the sealed cookie, the step-up proof is dropped, and the page receives who is signed in and no token. A second factor the organization asks for first passes on to the page as a sign-in's step does. The call is held to the same rules as the account calls: `POST` only, this site's own pages only, and `401 login_required` with nobody signed in.
