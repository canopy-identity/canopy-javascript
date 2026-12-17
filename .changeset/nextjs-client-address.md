---
"@canopy-io/nextjs": minor
---

The proxy no longer forwards an address a visitor can choose beside the secret key. `trustedProxyHops` has no default. On Vercel, with neither `trustedProxyHops` nor `clientAddress` set, the proxy reads `X-Forwarded-For` as `trustedProxyHops: 1`, as before, because Vercel replaces the header with the address it saw. On any other host, with neither set, it forwards no address, whatever headers arrive: the app keeps working, but Canopy counts every visitor as one caller, so they share one sign-in limit, and in production the proxy says so once through `console.warn`. An address from the header or from `clientAddress` is forwarded only when it is an IP address, IPv4 or IPv6; anything else is dropped, and in production the proxy warns once without quoting it.

An app that uses the embedded forms and is not on Vercel adds one setting on upgrade: `canopyProxy({ trustedProxyHops: n })`, where `n` is the number of its own proxies that add to `X-Forwarded-For` (`1` behind one reverse proxy or load balancer), or `clientAddress: (request) => …` where the host provides the address some other way. An app that signs in only through Hosted Login sends no address to Canopy and needs nothing.
