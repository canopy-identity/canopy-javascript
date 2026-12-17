---
"@canopy-io/nextjs": minor
---

Sign-in returns stay on your site, and a prefetch no longer signs anyone out.

- `/auth/sign-in?returnTo=` takes only a path on this site. A path that a URL parser reads as another site, such as `/<tab>/elsewhere.example`, `/<LF>/elsewhere.example`, `/<tab>\elsewhere.example` or `/x/..//elsewhere.example`, now comes back to `/`; before, the callback sent the browser to that other site.
- `/auth/sign-out` signs out only on a navigation. Next.js prefetches a `<Link href="/auth/sign-out">` as soon as it is on screen, which signed the person out; now a fetch or a prefetch of the route is answered `403` and ends nothing, and clicking the `<Link>` still signs out, because the router then navigates to the address in full. Both answers carry `Cache-Control: no-store`. An `<a href>` works as before. If your code calls the route with `fetch`, navigate to it instead.
