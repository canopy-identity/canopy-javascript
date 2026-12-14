/**
 * Generate the files under `src/generated/` from Canopy's published
 * conformance cases: the session cases (`session-conformance.json`), which
 * the Hosted Login client replays, and the Direct API sign-in cases
 * (`direct-conformance.json`), which the Direct API client replays.
 *
 * Fetched from a URL rather than vendored, for the reason the node package
 * fetches its types and authorization vectors: this repository is separate
 * from the API's, and a URL has exactly one version of the truth, the one
 * customers get.
 *
 * The output IS committed, so the suite runs without network access and a
 * diff of a file is a readable record of what changed in what a client must
 * do. The `--check` mode keeps that honest: CI regenerates and fails if a
 * committed copy no longer matches what is published, so a client cannot
 * pass cases Canopy no longer holds it to.
 *
 *   npm run generate          write the files
 *   npm run generate:check    fail if a committed file is stale
 *
 * Override a source with CANOPY_SESSION_CONFORMANCE_URL or
 * CANOPY_DIRECT_CONFORMANCE_URL (a URL or a local path), which is how you
 * develop against an unreleased API.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

interface Bundle {
  /** The committed file, relative to the package. */
  name: string;
  /** Where Canopy publishes it. */
  published: string;
  /** The environment variable that points it elsewhere. */
  override: string;
  /** What a stale file means for the client that replays it. */
  stale: string;
}

const BUNDLES: Bundle[] = [
  {
    name: "src/generated/session-conformance.json",
    published: "https://canopy-io.com/conformance/session.json",
    override: "CANOPY_SESSION_CONFORMANCE_URL",
    stale:
      "Canopy changed what a session client must do: run the suite, and make " +
      "`CanopyBrowserClient` answer the new cases before releasing.",
  },
  {
    name: "src/generated/direct-conformance.json",
    published: "https://canopy-io.com/conformance/direct.json",
    override: "CANOPY_DIRECT_CONFORMANCE_URL",
    stale:
      "Canopy changed what a Direct API client must do: run the suite, and " +
      "make `CanopyDirectClient` answer the new cases before releasing.",
  },
];

const checkOnly = process.argv.includes("--check");

/**
 * The cases, re-serialized so the committed bytes do not depend on how the
 * source happened to format them: the published copy is compact, a local one
 * is not, and the content is what has to match.
 */
async function generate(source: string): Promise<string> {
  const raw = /^https?:\/\//.test(source)
    ? await (async () => {
        const response = await fetch(source);

        if (!response.ok) {
          throw new Error(`${response.status} ${response.statusText}`);
        }

        return response.text();
      })()
    : readFileSync(source, "utf-8");

  return `${JSON.stringify(JSON.parse(raw), null, 2)}\n`;
}

function readExisting(path: string): string | null {
  try {
    return readFileSync(path, "utf-8");
  } catch {
    return null;
  }
}

/**
 * One bundle: written, or checked. Returns whether it failed.
 *
 * "Could not reach the source" and "the file is stale" are different answers
 * and get different exit codes, as in the node package: a contributor
 * offline, or a run before Canopy publishes, must not see a failure that
 * reads like the cases changed under them. Each bundle is answered on its
 * own, so one source out of reach never hides another file gone stale.
 */
async function run(bundle: Bundle): Promise<boolean> {
  const source = process.env[bundle.override] ?? bundle.published;
  const output = resolve(import.meta.dirname, "..", bundle.name);

  let generated: string;

  try {
    generated = await generate(source);
  } catch (error) {
    const reason = (error as Error).message.split("\n")[0] ?? "unknown";

    if (!checkOnly) {
      console.error(`✗ generate: could not read ${source}\n  ${reason}`);

      return true;
    }

    // Skipped, loudly. Silence here would read as "the file is current".
    console.log(
      `⊘ generate:check: SKIPPED: could not reach ${source}\n` +
        `  ${reason}\n` +
        `  The committed ${bundle.name} was NOT verified against it.`,
    );

    return false;
  }

  if (!checkOnly) {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, generated, "utf-8");
    console.log(
      `✓ generated ${bundle.name} (${generated.split("\n").length} lines) from ${source}`,
    );

    return false;
  }

  const existing = readExisting(output);

  if (existing === null) {
    console.error(
      `✗ generate:check: ${bundle.name} is missing. Run \`npm run generate\`.`,
    );

    return true;
  }

  if (existing !== generated) {
    console.error(
      `✗ generate:check: ${bundle.name} is stale: what Canopy publishes no ` +
        "longer matches the committed file.\n\n" +
        `  Run \`npm run generate\` and commit the result. ${bundle.stale}`,
    );

    return true;
  }

  console.log(`✓ generate:check: committed ${bundle.name} matches ${source}`);

  return false;
}

let failed = false;

for (const bundle of BUNDLES) {
  if (await run(bundle)) {
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
