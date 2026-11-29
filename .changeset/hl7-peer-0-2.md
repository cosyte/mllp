---
"@cosyte/mllp": patch
---

The optional `@cosyte/hl7` peer range is now `^0.1.5 || ^0.2.0`, so `@cosyte/mllp/ack-from-hl7` installs beside `@cosyte/hl7` 0.2 as well as 0.1.

The fallback acknowledgment that `buildMllpAck` writes for an inbound it cannot parse now appends its `MSA` segment through the peer's `withSegment` on 0.2, and through `addSegment` on the 0.1 line, which has no `withSegment`. The acknowledgment is the same on both lines.

What a caller must change: nothing while the peer stays on 0.1. With the peer on 0.2, every code it passes through carries the `HL7_` prefix, so a comparison with `"ACK_NO_CORRELATION_ID"` in `MllpAck.warnings` becomes `"HL7_ACK_NO_CORRELATION_ID"`, and a fatal code on an `Hl7ParseError` from `detectMode` reads `"HL7_NO_MSH_SEGMENT"` where it read `"NO_MSH_SEGMENT"`.
