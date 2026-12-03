/**
 * Generate `src/generated/session-conformance.json` from Canopy's published
 * session conformance cases.
 *
 * Fetched from a URL rather than vendored, for the reason the node package
 * fetches its types and authorization vectors: this repository is separate
 * from the API's, and a URL has exactly one version of the truth, the one
 * customers get.
 *
 * The output IS committed, so the suite runs without network access and a
 * diff of the file is a readable record of what changed in the session a
 * client must keep. The `--check` mode keeps that honest: CI regenerates and
 * fails if the committed copy no longer matches what is published, so the
 * client cannot pass cases Canopy no longer holds it to.
 *
 *   npm run generate          write the file
 *   npm run generate:check    fail if the committed file is stale
 *
 * Override the source with CANOPY_SESSION_CONFORMANCE_URL (a URL or a local
 * path), which is how you develop against an unreleased API.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const DEFAULT_SOURCE = "https://canopy-io.com/conformance/session.json";
const NAME = "src/generated/session-conformance.json";
const OUTPUT = resolve(
  import.meta.dirname,
  "../src/generated/session-conformance.json",
);

const checkOnly = process.argv.includes("--check");
const source = process.env["CANOPY_SESSION_CONFORMANCE_URL"] ?? DEFAULT_SOURCE;

/**
 * The cases, re-serialized so the committed bytes do not depend on how the
 * source happened to format them: the published copy is compact, a local one
 * is not, and the content is what has to match.
 */
async function generate(): Promise<string> {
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
 * "Could not reach the source" and "the file is stale" are different answers
 * and get different exit codes, as in the node package: a contributor
 * offline, or a run before Canopy publishes, must not see a failure that
 * reads like the session changed under them.
 */
let generated: string;

try {
  generated = await generate();
} catch (error) {
  const reason = (error as Error).message.split("\n")[0] ?? "unknown";

  if (!checkOnly) {
    console.error(`✗ generate: could not read ${source}\n  ${reason}`);
    process.exit(1);
  }

  // Skipped, loudly. Silence here would read as "the file is current".
  console.log(
    `⊘ generate:check: SKIPPED: could not reach ${source}\n` +
      `  ${reason}\n` +
      `  The committed ${NAME} was NOT verified against it.`,
  );
  process.exit(0);
}

if (!checkOnly) {
  mkdirSync(dirname(OUTPUT), { recursive: true });
  writeFileSync(OUTPUT, generated, "utf-8");
  console.log(
    `✓ generated ${NAME} (${generated.split("\n").length} lines) from ${source}`,
  );
  process.exit(0);
}

const existing = readExisting(OUTPUT);

if (existing === null) {
  console.error(
    `✗ generate:check: ${NAME} is missing. Run \`npm run generate\`.`,
  );
  process.exit(1);
}

if (existing !== generated) {
  console.error(
    `✗ generate:check: ${NAME} is stale: what Canopy publishes no longer ` +
      "matches the committed file.\n\n" +
      "  Run `npm run generate` and commit the result. Canopy changed what a " +
      "session client must do: run the suite, and make `CanopyBrowserClient` " +
      "answer the new cases before releasing.",
  );
  process.exit(1);
}

console.log(`✓ generate:check: committed ${NAME} matches ${source}`);
