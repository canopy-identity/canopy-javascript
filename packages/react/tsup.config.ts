import { defineConfig } from "tsup";

/**
 * Dual ESM + CJS like the other packages. The `"use client"` banner marks
 * each module for React Server Components frameworks: every export holds
 * state or runs effects, so it belongs on the client. Tree-shaking is left to
 * the app's bundler, because Rollup's pass here would drop the directive.
 *
 * Each import path the package publishes is one line in `entry` (and its
 * block in `package.json`'s `exports`); the sign-in form has its own, so an
 * app that never imports it never bundles it. The entries share no module of
 * this package, so nothing is split out between them.
 *
 * ES2022, as `@canopy-io/browser` is built: `#private` members stay as
 * written, so a minifier can drop what an app never uses.
 */
export default defineConfig({
  entry: {
    index: "src/index.ts",
    "sign-in-form": "src/sign-in-form-entry.ts",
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
