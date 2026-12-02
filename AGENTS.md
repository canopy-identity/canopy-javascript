# AGENTS.md

Guidance for AI coding agents.

## Integrating Canopy into an application

Use the Canopy agent skill in [canopy-identity/canopy-plugins](https://github.com/canopy-identity/canopy-plugins) (`plugins/canopy/skills/canopy/SKILL.md` there). It covers choosing a sign-in shape, verifying tokens, authorizing with `@canopy-io/nestjs` or `@canopy-io/node`, the access models, webhooks, and the mistakes to avoid. Start with `SKILL.md`; it links the rest.

## Working in this repository

- npm workspaces: `packages/node` (`@canopy-io/node`) and `packages/nestjs` (`@canopy-io/nestjs`). `CONTRIBUTING.md` covers building, testing and releasing.
- `npm run verify` builds, lints, typechecks, checks the generated types against the published spec, runs the tests and bundles small apps against the built packages (`scripts/check-bundles.mjs`), failing when one holds a form it never imported.
- `src/generated/types.ts` is generated from the published OpenAPI document; never edit it by hand (`npm run generate`).
- `@canopy-io/node` has zero runtime dependencies, and CI enforces it.
- Every change to a published package carries a changeset (`npm run changeset`).
- When the SDK's behaviour or options change, the skill in `canopy-identity/canopy-plugins` follows once the packages are published: its code blocks compile against the published versions it pins, and its rules must stay true. The Canopy repository runs the blocks of `nestjs.md`, `express.md` and `node.md` against a live Canopy (`apps/_sandbox-skill` there, on every pull request and release, and after each publish here).
