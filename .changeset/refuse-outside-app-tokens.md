---
"@canopy-io/node": minor
"@canopy-io/nestjs": minor
---

`TokenVerifier` refuses a token issued to an outside app (an OAuth client registered as another company's app, `app_kind: "third_party"`) with the new code `token.third_party_app_not_allowed`, which `tokenErrorStatus` answers `401`. `CanopyTokenGuard` in `@canopy-io/nestjs` answers it `401` too. Before, such a token was refused by its audience alone, so an API that listed the outside app's `client_id` in `audience` let that company call it as the person who signed in. The outside app's own code, verifying the tokens issued to it, sets `allowThirdPartyAppTokens: true`. `CanopyTokenClaims` types `app_kind`.
