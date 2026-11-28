---
"@cosyte/mllp": patch
---

The subpaths `@cosyte/mllp/testing`, `@cosyte/mllp/ack-from-hl7`, and `@cosyte/mllp/arbitraries` now resolve their types for a TypeScript project that uses the older `node` (node10) module resolution, through a `typesVersions` map in `package.json`; before, such a project found no types for them.
