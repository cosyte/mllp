---
"@cosyte/mllp": patch
---

The optional peer range on `@cosyte/hl7`, which only `@cosyte/mllp/ack-from-hl7` uses, is now `^0.1.5`, the release our tests run against; it was `>=0.0.0`, which admitted versions nothing had tested.

What a caller must change: if you use `@cosyte/mllp/ack-from-hl7` with a `@cosyte/hl7` older than 0.1.5, upgrade `@cosyte/hl7` to 0.1.5 or later on the 0.1 line.
