# @canopy-io/nextjs

## 0.2.1

### Patch Changes

- Updated dependencies [30c915c]
  - @canopy-io/node@0.28.0

## 0.2.0

### Minor Changes

- 09d63c0: Adds the embedded sign-in form to `@canopy-io/nextjs`, with the session kept on the server. `<SignInForm>` from `@canopy-io/nextjs/client` draws the form in a page of the app; a server component hands it `signInFormProps()`, which returns the publishable key, Canopy's origin and the proxy's route and never a secret. `canopyProxy` answers the form at `/auth/direct` (`routes.direct`): only the Direct API calls the form makes, only from a page whose `Origin` is `CANOPY_APP_URL` (and whose `Sec-Fetch-Site`, when sent, is `same-origin`), only as one JSON object of at most 64 KB. Each is forwarded to Canopy with the configured publishable key and the secret `CANOPY_API_KEY`, the browser's address, user agent and language, and nothing else of the browser's. The access and refresh tokens are sealed into the session cookie and taken out of the answer, so the browser receives who signed in and the next screen; an answer with an access token and no refresh token (a secret key from another Environment) is refused with `500` and sets no cookie. Canopy's cookies are never passed on, every answer is `Cache-Control: no-store`, and a failure to reach Canopy is a `502` in its `{ error }` shape. A remembered device is kept in its own encrypted cookie and sent back on the next sign-in. Refresh and sign-out of such a session go through the Direct API from the proxy; `auth()` verifies its token with the Environment's id as the audience (a Hosted Login session's with the client id, never either for both) and fills `user` from the identity kept in the cookie. `signInPage` sends a signed-out visitor from a protected path to the app's own sign-in page, and `clientAddress` reads the browser's address where `X-Forwarded-For` is not the host's. On a custom auth domain, whose issuer names no Environment, `CANOPY_ENVIRONMENT_ID` (option `environmentId`) gives the Environment's id; it must be a UUID, and the same Environment as an issuer that names one. `CANOPY_CLIENT_ID` and `CANOPY_CLIENT_SECRET` are now required only by Hosted Login, `CANOPY_PUBLISHABLE_KEY` and `CANOPY_API_KEY` only by the form, each naming what needs it when missing. The session cookie now records how the person signed in, so a session sealed by an earlier version reads as signed out.
  
  `createCanopyDirectClient` takes `session: "server"` for a page whose own server keeps the session: a sign-in carries no token, the client reports `signed-in` with the identity, never refreshes, and anything that would need the access token throws `CanopyAuthError` with the code `server_held_session` (`SERVER_HELD_SESSION`). `publicBaseUrl` (default `baseUrl`) is where the browser reaches Canopy itself: the configuration, the form's words and CSS, and the social and SSO starts; `mountSignIn` gives it to `<canopy-captcha>`. With neither option set, nothing changes.

### Patch Changes

- Updated dependencies [8abdc13]
- Updated dependencies [f1fca62]
- Updated dependencies [09d63c0]
- Updated dependencies [9893c6f]
- Updated dependencies [09d63c0]
- Updated dependencies [eaee2f6]
  - @canopy-io/browser@0.6.0
  - @canopy-io/node@0.27.0
  - @canopy-io/react@0.2.0

## 0.1.0

### Minor Changes

- 558786a: Add `@canopy-io/nextjs`: sign a Next.js app in on the server through Canopy's hosted login as a confidential client, keep the session in an encrypted HttpOnly cookie, refresh it in the proxy, and check permissions in server components, route handlers and server actions with `auth()`. Checks the access token can answer cost no request; checks at a node read the identity's grants through `@canopy-io/node`'s local authorizer.
