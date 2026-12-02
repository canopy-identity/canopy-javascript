import { defineConfig } from "tsup";

/**
 * The main entry runs on the server only: the proxy, `auth()` and the
 * session helpers. The others are what a client component imports, each
 * marked `"use client"` for React Server Components: `client` is the session
 * provider and hook, which hold no token and send nothing, and `sign-in-form`
 * and `account-form` are the embedded forms, each on its own path so an app
 * that never imports one never bundles it. The forms make the only
 * requests, to Canopy's public reads and to the proxy's direct route. A new
 * client entry is one line in `clientEntry` (and its block in
 * `package.json`'s `exports`).
 */
const clientEntry = {
  client: "src/client.tsx",
  "sign-in-form": "src/sign-in-form.tsx",
  "account-form": "src/account-form.tsx",
};

const shared = {
  format: ["esm", "cjs"] as ("esm" | "cjs")[],
  outExtension: ({ format }: { format: string }) => ({
    js: format === "cjs" ? ".cjs" : ".js",
  }),
  dts: true,
  sourcemap: true,
  target: "es2022",
  // Next.js, React and the SDKs come from the app; none is bundled.
  external: [
    "next",
    "react",
    "@canopy-io/node",
    "@canopy-io/browser",
    "@canopy-io/react",
  ],
};

export default defineConfig([
  {
    ...shared,
    entry: ["src/index.ts"],
    // Both builds write into dist at once, so neither cleans it; the build
    // script empties it first.
    clean: false,
    platform: "node",
  },
  {
    ...shared,
    entry: clientEntry,
    clean: false,
    platform: "neutral",
    banner: { js: '"use client";' },
    // Each client entry is one self-contained module carrying its own
    // directive; they share only a pure function, so nothing is split out.
    splitting: false,
  },
]);
