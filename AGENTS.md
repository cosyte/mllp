# AGENTS.md

`@cosyte/mllp` is our MLLP client and server for HL7 v2 in Node.js and TypeScript, published on npm
under MIT with zero runtime dependencies. Parsing belongs to the optional peer `@cosyte/hl7`, which
only the `@cosyte/mllp/ack-from-hl7` subpath uses.

This file holds commands and rules. An explanation of how something works belongs in
`docs-content/`: how the suite, the mutation run and the properties run is in
`docs-content/testing-and-quality.md`, and what the benchmarks measure is in
`docs-content/performance.md`.

## Build and test

Use Node.js 22.22.2 or later (the shared tooling in `@cosyte/process` needs it; the published
package itself runs on any Node.js 22) and the pnpm that `packageManager` in `package.json` pins,
first on PATH.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm test
```

## The gate

Run these from the repository root before you push. Each block is one CI job, in the order its
steps run there.

The `verify` job of `ci` (Node.js 22, 24 and 26, on Linux, macOS and Windows):

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm format:check
pnpm -s phi-scan
pnpm test
pnpm test:coverage
pnpm build
pnpm attw
```

The `examples` job (Node.js 22, 24 and 26), against the built package:

```sh
pnpm build
pnpm examples
```

The `documents` job:

```sh
pnpm check:readme
pnpm check:claude-card
pnpm check:catalog
pnpm check:process
pnpm check:docs-content
pnpm check:docs-reference
```

The `no-emdash` and `no-internal-refs` workflows:

```sh
pnpm check:no-emdash
pnpm check:no-internal-refs
```

The `coverage-ratchet`, `scaling-gate` and mutation jobs of `ci`:

```sh
pnpm test:coverage && pnpm quality:check --base origin/main
pnpm test:perf
pnpm mutate changed --base origin/main && pnpm quality:mutation --base origin/main
```

CI shares the changed-files mutation run out across parallel jobs and merges their reports; the
local command runs the same mutants in one process, so it is slow on a large change.

## Rules

- Synthetic data only. Real patient data never enters this repository: not in a fixture, a test, a
  log, an issue, or a commit. `pnpm phi-scan` runs on every commit.
- A change to anything in the npm tarball (`src/`, `README.md`, or a `package.json` field npm
  shows) carries a patch changeset (`pnpm changeset`); `.changeset/README.md` says how to write it.
- After changing a public export or its doc comment, run `pnpm docs:reference` and commit the pages
  in `docs-content/api/`; `pnpm check:docs-reference` fails when they differ.
- Never run `pnpm mutate:full` locally: `weekly-mutation.yml` runs it in shards.
- No em or en dashes anywhere, commit messages included.

`CLAUDE.md` holds the rules that bind changes here and the failure behind each.

## Contributing

Contributions follow the organization's
[contributing guide](https://github.com/cosyte/.github/blob/main/CONTRIBUTING.md). A pull request
title is `type(scope): description`, and its body has the sections What, Why, Proof, and Choices.
