---
"@cosyte/mllp": minor
---

The acknowledgment-type warning codes `MLLP_ACK_ACCEPT_TYPE_UNRECOGNISED` and `MLLP_ACK_APPLICATION_TYPE_UNRECOGNISED` are now spelled `MLLP_ACK_ACCEPT_TYPE_UNRECOGNIZED` and `MLLP_ACK_APPLICATION_TYPE_UNRECOGNIZED`, and the `Hl7Peer` type from `@cosyte/mllp/ack-from-hl7` names the peer's fatal code registry `HL7_FATAL_CODES` in place of `FATAL_CODES`.

What a caller must change: each row below is one change, with what to search your code for. Where an earlier name still works, it is deprecated and is removed in the next minor release.

| Before | After | Find it in your code | Earlier name kept? |
| --- | --- | --- | --- |
| the code `"MLLP_ACK_ACCEPT_TYPE_UNRECOGNISED"` on an `ackModeWarning` or `'warning'` event | `"MLLP_ACK_ACCEPT_TYPE_UNRECOGNIZED"` | `grep -rn ACCEPT_TYPE_UNRECOGNISED` | No: a code is a string, and it changes for every caller at once |
| the code `"MLLP_ACK_APPLICATION_TYPE_UNRECOGNISED"` | `"MLLP_ACK_APPLICATION_TYPE_UNRECOGNIZED"` | `grep -rn APPLICATION_TYPE_UNRECOGNISED` | No, for the same reason |
| `Hl7Peer.FATAL_CODES`, as `loadHl7Peer().FATAL_CODES` | `Hl7Peer.HL7_FATAL_CODES`, as `loadHl7Peer().HL7_FATAL_CODES` | `grep -rn "\.FATAL_CODES"` | Yes, deprecated, while the peer still exports `FATAL_CODES` |

`Hl7Peer.HL7_FATAL_CODES` is read from `@cosyte/hl7` 0.2, whose fatal codes carry the `HL7_` prefix. The peer's 0.1 line does not export it, so with that line installed the property is `undefined` and `FATAL_CODES` is still the one to read. The warnings themselves are unchanged: they are raised in the same cases and carry the same fields and message text.
