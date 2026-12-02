import { defineConfig, type Options } from "tsup";

type EsbuildPlugin = NonNullable<Options["esbuildPlugins"]>[number];

/**
 * Each import path the package publishes, and the module behind it. The main
 * entry holds the two clients, the errors and the types; each form is its own
 * entry, so an app that never imports a form never bundles one. A new entry
 * is one line here and its block in `package.json`'s `exports`.
 */
const entry = {
  index: "src/index.ts",
  "sign-in-form": "src/sign-in-form.ts",
  "account-form": "src/account-form.ts",
};

/**
 * A form takes what it shares with the main entry (the Direct API client,
 * the errors) from `./index.js`, so that code exists once at runtime. In ESM
 * the shared code lands in a chunk both entries import. The CommonJS build
 * does not split, so there each form entry loads the published main entry
 * instead of bundling a second copy of it: two copies would mean two
 * `CanopyAuthError` classes, and `instanceof` would fail for an app that
 * imports the errors from the main entry and the form from its own path.
 */
const loadMainEntry: EsbuildPlugin = {
  name: "load-main-entry",
  setup(build) {
    build.onResolve({ filter: /^\.\/index\.js$/ }, () => ({
      path: "./index.cjs",
      external: true,
    }));
  },
};

/**
 * Dual ESM + CJS like the other packages: a bundler picks whichever it
 * prefers, and the ESM build also loads straight from a `<script
 * type="module">` with no bundler at all.
 *
 * ES2022 keeps `#private` class members as they are written. Lowered to an
 * older target they become helper calls a minifier cannot prove unused, and
 * esbuild then keeps every class in the file, a form an app never imports
 * included.
 */
const shared = {
  entry,
  outExtension: ({ format }: { format: string }) => ({
    js: format === "cjs" ? ".cjs" : ".js",
  }),
  sourcemap: true,
  treeshake: true,
  platform: "browser",
  target: "es2022",
  // No runtime dependencies: anything that appeared in the bundle would be a
  // mistake worth failing on.
  external: [],
} satisfies Options;

export default defineConfig([
  // Both builds write into dist at once, so neither cleans it; the build
  // script empties it first.
  {
    ...shared,
    format: ["esm"],
    splitting: true,
    clean: false,
    dts: true,
  },
  {
    ...shared,
    format: ["cjs"],
    splitting: false,
    clean: false,
    dts: true,
    esbuildPlugins: [loadMainEntry],
  },
]);
