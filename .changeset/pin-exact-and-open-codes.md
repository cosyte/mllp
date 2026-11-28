---
"@cosyte/mllp": patch
---

The README now tells you to pin an exact version of `@cosyte/mllp` (`pnpm add --save-exact @cosyte/mllp`) and read the changelog before upgrading, since every release is a patch and a patch may carry a change you must act on.

The doc comment on the warning code registry no longer says new codes arrive only in minor versions: the set is open, a code may be added in any release, and renaming or removing one is a change a caller must act on.
