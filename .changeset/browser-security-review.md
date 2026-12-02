---
"@canopy-io/browser": patch
---

Hardening from a security review of the Direct API client and the embedded forms.

- The forms clean the customer's notice and footer content again before drawing it, by the API's own rule: parsed inert and rebuilt from the elements the API keeps (`a`, `p`, `strong`, `em`, `br`, `ul`, `ol`, `li`, `img`), a link's `href` and an image's `src` and `alt`, each an absolute https address, every link opening in a new tab with `rel="noopener noreferrer"`. Scripts, styles, frames and every other element (its words kept), attribute and handler are dropped. A support, terms or privacy link outside what the API takes for its field, and a logo that is not an absolute https address (or http on `localhost`, `127.0.0.1` or `[::1]`), are not drawn. The footer's links now open with `rel="noopener noreferrer"`.
- The recovery codes' download keeps no code in the page: the file is made the first time the link is pressed, kept while the recovery codes screen is shown so another press saves the same file, and revoked when the form leaves that screen or unmounts.
- A step-up that answers after its session ended, changed organization or became another person's is not held, and is refused with `session_changed`; with `session: "server"`, the page's server is asked to drop the copy it kept. A refresh that names another person drops the proof, and the account form drops it when it unmounts.
- A sign-in or an organization switch that answers after sign-out is not kept: it is refused with `session_changed`, the client stays signed out, and the session that answer opened is signed out with one `logout` call.
- `start()` restores the session after a return this browser did not start, and still answers `state_mismatch`.
- An id or a provider put into a request's path that is empty, `.` or `..`, or holds a slash or a backslash, throws a `TypeError` and sends nothing.
- The browser is sent only to an `https:` address, or `http:` on `localhost`, `127.0.0.1` or `[::1]`: a social or SSO start, or a link's provider page, anywhere else is refused with `insecure_redirect`.
