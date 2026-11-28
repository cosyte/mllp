import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { configDefaults } from "vitest/config";

import { cosyteVitest } from "@cosyte/vitest-config";

/** The coverage floor `quality-floor.json` holds for this package: the one place it is written. */
interface CoverageFloor {
  readonly lines: number;
  readonly branches: number;
  readonly functions: number;
  readonly statements: number;
}

/**
 * The coverage floor from `quality-floor.json`. A floor file with no coverage block for this
 * package throws here, before any test runs, rather than falling back to a number of its own.
 */
function readCoverageFloor(): CoverageFloor {
  const file = fileURLToPath(new URL("quality-floor.json", import.meta.url));
  const floor = (
    JSON.parse(readFileSync(file, "utf8")) as {
      packages?: Record<string, { coverage?: Partial<CoverageFloor> }>;
    }
  ).packages?.["."]?.coverage;
  const { lines, branches, functions, statements } = floor ?? {};
  if (
    typeof lines !== "number" ||
    typeof branches !== "number" ||
    typeof functions !== "number" ||
    typeof statements !== "number"
  ) {
    throw new Error(
      `${file}: packages["."].coverage must give lines, branches, functions and statements`,
    );
  }
  return { lines, branches, functions, statements };
}

/** The `src/` subdirectories held to the floor one by one, on top of the whole of `src/`. */
const COVERAGE_DIRS = [
  "framing",
  "client",
  "connection",
  "server",
  "transport",
  "ack-from-hl7",
  "arbitraries",
  "differential",
] as const;

const coverageFloor = readCoverageFloor();

/**
 * Vitest config for @cosyte/mllp from the shared @cosyte/vitest-config standard.
 *
 * Coverage is held to the floor in `quality-floor.json`, for `src/` as a whole (barrels excepted,
 * per the shared standard) and for each directory in `COVERAGE_DIRS`, so a directory cannot fall
 * below the floor on the strength of the others; `pnpm test:coverage` enforces it. A floor only
 * rises: a line that truly cannot be reached carries an inline `v8 ignore` comment naming its
 * reason, never a lowered number.
 *
 * TIMEOUTS. The rule is that a case needing more than this ceiling states its OWN budget at its
 * own site, with the reason, so the ceiling never has to be widened for one case and never
 * becomes the thing standing between a loaded machine and a false red. Which sites do that is
 * deliberately NOT listed here, because a list in this comment went stale inside one slice; read
 * them off the tests, and note two spellings, the `{ timeout: N }` options object and a bare
 * trailing number on `it`. `hookTimeout` was removed because it was set to exactly
 * Vitest's own default and changed nothing. `testTimeout` is kept at 10_000, not because the
 * suite needs it (measured, the slowest case with no budget of its own is well under Vitest's
 * own 5,000 ms default even under concurrent suites) but because nothing measured asks it to
 * move. Figures, method and what the trim bought are in CHANGELOG.md, not repeated here.
 */
export default cosyteVitest({
  coverageThresholds: {
    ...coverageFloor,
    ...Object.fromEntries(COVERAGE_DIRS.map((dir) => [`src/${dir}/**`, { ...coverageFloor }])),
  },
  test: {
    globals: false,
    environment: "node",
    include: ["test/**/*.test.ts", "src/**/*.test.ts"],
    exclude: [...configDefaults.exclude],
    testTimeout: 10_000,
  },
});
