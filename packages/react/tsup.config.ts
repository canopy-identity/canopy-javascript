import { defineConfig } from "tsup";

/**
 * Dual ESM + CJS like the other packages. The `"use client"` banner marks
 * each module for React Server Components frameworks: every export holds
 * state or runs effects, so it belongs on the client. Tree-shaking is left to
 * the app's bundler, because Rollup's pass here would drop the directive.
 *
 * Each import path the package publishes is one line in `entry` (and its
 * block in `package.json`'s `exports`); each form has its own, so an app
 * that never imports one never bundles it. The two form entries share one
 * small pure function, which the ESM build splits into a chunk of its own
 * (carrying the same directive); the CommonJS build does not split, so each
 * holds its own copy.
 *
 * ES2022, as `@canopy-io/browser` is built: `#private` members stay as
 * written, so a minifier can drop what an app never uses.
 */
export default defineConfig({
  entry: {
    index: "src/index.ts",
    "sign-in-form": "src/sign-in-form-entry.ts",
    "account-form": "src/account-form-entry.ts",
  },
  format: ["esm", "cjs"],
  outExtension: ({ format }) => ({ js: format === "cjs" ? ".cjs" : ".js" }),
  dts: true,
  clean: true,
  sourcemap: true,
  platform: "browser",
  target: "es2022",
  banner: { js: '"use client";' },
  // React comes from the app; the browser client is this package's one
  // dependency and is installed beside it, never bundled into it.
  external: ["react", "@canopy-io/browser"],
});
