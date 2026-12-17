---
"@canopy-io/browser": minor
---

`CanopyAuthError` has `correlationId`, the id Canopy logged the request under, on an error answered by an endpoint: from the error body's `correlation_id`, else the `X-Correlation-Id` header, which Canopy exposes to pages on other origins. Quote it to Canopy's support.
