#!/usr/bin/env node
/**
 * Bundle small apps against the built packages, with esbuild and with
 * Rollup, and fail when an app holds code it never imported.
 *
 * Each form ships on its own import path so an app that never imports it
 * never bundles it. That holds only while every bundler can drop what the
 * app leaves unused, and the two bundlers differ: esbuild keeps a class it
 * cannot prove free of side effects, Rollup drops more. A target or a build
 * change that undoes it shows up in no test and no type, only in the bytes,
 * so this measures the bytes.
 *
 * Run after `npm run build`; it reads each package's `dist` through its
 * `exports` map, as an app's bundler would.
 *
 * Usage:
 *   node scripts/check-bundles.mjs
 */
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { build, transform } from "esbuild";
import { rollup } from "rollup";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The most a hosted-only app may weigh, minified. */
const HOSTED_LIMIT = 20_000;

/**
 * What marks each form in a bundle: the event each dispatches, which only
 * its own code holds. Both forms draw the hosted pages' `hp-*` classes from
 * the parts they share, so those mark the shared parts, which an app holds
 * only with a form.
 */
const MARKERS = {
  "sign-in form": /canopy-sign-in:signed-in/,
  "account form": /canopy-account:session-ended/,
  "form parts": /\bhp-[a-z]/,
};

/** Imported by the apps but provided by the app itself, never measured. */
const EXTERNAL = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "next/navigation",
  "@angular/core",
];

/**
 * The apps. `holds` names what the app imports, which must be in its bundle
 * (otherwise a marker that stopped matching would pass every check); every
 * other marker in `MARKERS` must be absent. `limit` caps the minified size.
 * A new form's app is one more line.
 */
const APPS = [
  {
    name: "browser: hosted sign-in only",
    source: `import { CanopyBrowserClient } from "@canopy-io/browser";
      globalThis.app = new CanopyBrowserClient({ clientId: "c", issuer: "https://i" });`,
    limit: HOSTED_LIMIT,
  },
  {
    name: "browser: Direct API only",
    source: `import { createCanopyDirectClient } from "@canopy-io/browser";
      globalThis.app = createCanopyDirectClient({ publishableKey: "pk", baseUrl: "https://b" });`,
  },
  {
    name: "browser: sign-in form",
    source: `import { mountSignIn } from "@canopy-io/browser/sign-in-form";
      globalThis.app = mountSignIn(document.body, { publishableKey: "pk", baseUrl: "https://b" });`,
    holds: ["sign-in form", "form parts"],
  },
  {
    name: "browser: account form",
    source: `import { mountAccount } from "@canopy-io/browser/account-form";
      globalThis.app = mountAccount(document.body, { publishableKey: "pk", baseUrl: "https://b" });`,
    holds: ["account form", "form parts"],
  },
  {
    name: "browser: sign-in form and account form",
    source: `import { mountSignIn } from "@canopy-io/browser/sign-in-form";
      import { mountAccount } from "@canopy-io/browser/account-form";
      globalThis.app = [mountSignIn, mountAccount];`,
    holds: ["sign-in form", "account form", "form parts"],
  },
  {
    name: "react: provider and hooks",
    source: `import { CanopyProvider, useAuth } from "@canopy-io/react";
      globalThis.app = [CanopyProvider, useAuth];`,
  },
  {
    name: "react: sign-in form",
    source: `import { SignInForm } from "@canopy-io/react/sign-in-form";
      globalThis.app = SignInForm;`,
    holds: ["sign-in form", "form parts"],
  },
  {
    name: "react: account form",
    source: `import { AccountForm } from "@canopy-io/react/account-form";
      globalThis.app = AccountForm;`,
    holds: ["account form", "form parts"],
  },
  {
    name: "angular: sign-in form",
    source: `import { CanopySignInFormComponent } from "@canopy-io/angular/sign-in-form";
      globalThis.app = CanopySignInFormComponent;`,
    holds: ["sign-in form", "form parts"],
  },
  {
    name: "angular: account form",
    source: `import { CanopyAccountFormComponent } from "@canopy-io/angular/account-form";
      globalThis.app = CanopyAccountFormComponent;`,
    holds: ["account form", "form parts"],
  },
  {
    name: "nextjs: client session",
    source: `import { CanopySessionProvider, useCanopySession } from "@canopy-io/nextjs/client";
      globalThis.app = [CanopySessionProvider, useCanopySession];`,
  },
  {
    name: "nextjs: sign-in form",
    source: `import { SignInForm } from "@canopy-io/nextjs/sign-in-form";
      globalThis.app = SignInForm;`,
    holds: ["sign-in form", "form parts"],
  },
  {
    name: "nextjs: account form",
    source: `import { AccountForm } from "@canopy-io/nextjs/account-form";
      globalThis.app = AccountForm;`,
    holds: ["account form", "form parts"],
  },
];

/**
 * Where an import of a built package leads: its `exports` entry under the
 * `import` condition, the way a bundler resolves it. Anything else is left
 * to the bundler.
 */
function resolveExport(specifier) {
  const match = /^@canopy-io\/([^/]+)(\/.+)?$/.exec(specifier);

  if (!match) {
    return undefined;
  }

  const directory = join(ROOT, "packages", match[1]);
  const manifest = JSON.parse(
    readFileSync(join(directory, "package.json"), "utf8"),
  );
  const target = manifest.exports?.[`.${match[2] ?? ""}`];
  const file =
    target?.import?.default ?? target?.import ?? target?.default ?? target;

  if (typeof file !== "string") {
    throw new Error(`${specifier} is not in ${match[1]}'s exports`);
  }

  return join(directory, file);
}

async function withEsbuild(source) {
  const result = await build({
    stdin: { contents: source, resolveDir: ROOT, loader: "js" },
    bundle: true,
    write: false,
    minify: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    external: EXTERNAL,
    logLevel: "silent",
  });

  return result.outputFiles[0].text;
}

async function withRollup(source) {
  const bundle = await rollup({
    input: "app",
    external: EXTERNAL,
    plugins: [
      {
        name: "app",
        resolveId: (id) => (id === "app" ? id : resolveExport(id)),
        load: (id) => (id === "app" ? source : undefined),
      },
    ],
    // The client entries begin with "use client", which a bundler that
    // is not a React Server Components framework reports and drops.
    onwarn(warning, warn) {
      if (warning.code !== "MODULE_LEVEL_DIRECTIVE") {
        warn(warning);
      }
    },
  });
  const { output } = await bundle.generate({ format: "es" });

  await bundle.close();

  // Rollup does not minify; esbuild's minifier makes the sizes comparable.
  const { code } = await transform(output[0].code, {
    minify: true,
    target: "es2022",
  });

  return code;
}

const BUNDLERS = [
  ["esbuild", withEsbuild],
  ["Rollup", withRollup],
];

const failures = [];
const rows = [];

for (const app of APPS) {
  for (const [bundler, bundle] of BUNDLERS) {
    const code = await bundle(app.source);
    const size = Buffer.byteLength(code);
    const notes = [];

    rows.push([app.name, bundler, size]);

    if (app.limit !== undefined && size > app.limit) {
      notes.push(`is ${size} bytes, over the ${app.limit}-byte limit`);
    }

    for (const [form, marker] of Object.entries(MARKERS)) {
      if (marker === undefined) {
        continue;
      }

      const held = marker.test(code);
      const imported = (app.holds ?? []).includes(form);

      if (imported && !held) {
        notes.push(`does not hold the ${form} it imports`);
      }

      if (!imported && held) {
        notes.push(`holds the ${form}, which it never imports`);
      }
    }

    for (const note of notes) {
      failures.push(`${app.name} (${bundler}) ${note}`);
    }
  }
}

const width = Math.max(...rows.map(([name]) => name.length));

console.log("Minified bundle sizes:");

for (const [name, bundler, size] of rows) {
  console.log(
    `  ${name.padEnd(width)}  ${bundler.padEnd(7)}  ${String(size).padStart(7)} bytes`,
  );
}

for (const [form, marker] of Object.entries(MARKERS)) {
  if (marker === undefined) {
    console.log(`Not checked: no app may hold the ${form} (it has no marker).`);
  }
}

if (failures.length > 0) {
  console.error("\nBundle check failed:");

  for (const failure of failures) {
    console.error(`  ${failure}`);
  }

  process.exit(1);
}

console.log("Bundle check passed.");
