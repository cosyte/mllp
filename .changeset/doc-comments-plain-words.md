---
"@cosyte/mllp": patch
---

The doc comments in the published type declarations no longer cite our internal tracking ids or a file outside the package; each says in words what the code does.

The comment on `getStats().warningsByCode` now also says that the code set may grow in any release, so a caller keeps a default branch, and that removing or renaming a code is a change a caller must act on. No behavior changes.
