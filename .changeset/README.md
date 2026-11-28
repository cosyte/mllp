# Changesets

This folder is managed by [Changesets](https://github.com/changesets/changesets). Changesets drives
the **version bump**, the **publish**, and the **release section in `CHANGELOG.md`**: a release
writes its own version heading there from the changesets it consumed. So **the changeset summary is
the changelog entry**. Write it there and do not hand-edit `CHANGELOG.md`, whose sections above
`## Released before this file was generated` are generated output.

## When to add one

A change to anything in the npm tarball gets a changeset: `src/`, `README.md`, or a `package.json`
field npm shows. Create it with:

```bash
pnpm changeset
```

A change to `docs-content/`, the tests, CI, or `scripts/` gets none, and an empty changeset
(`changeset add --empty`) is never written.

Every changeset is a **patch**, whatever it carries: a fix, an addition, or a break. A minor or a
major happens only when the maintainer says so. Because the version no longer signals a break, the
README tells consumers to pin an exact version, and the summary has to say what changed.

## What to write

- Write for a user of the package: name the API in backticks, then say what it did before and what
  it does now. The first sentence becomes one bullet of the GitHub release, so it stands alone and
  is at most 400 characters; the detail goes in the paragraphs after it.
- A change a caller must act on has a paragraph that opens `What a caller must change:` and says
  what to edit. A change that needs nothing from callers carries no marker at all.
- Adding a warning or error code needs nothing from a caller: code sets are open, and callers keep
  a default branch. Renaming or removing a code is a change a caller must act on, and carries the
  marker.
- No line starts with `#`, no em or en dash appears, and no internal tracking reference appears
  anywhere in it.
