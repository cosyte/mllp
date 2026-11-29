# phi-scan bypass log

This file logs every `--allow-fixture <path>` bypass of `scripts/phi-scan.ts`. The scanner refuses
an `--allow-fixture <path>` unless this file holds an entry for the same path, and a run that
withdraws a path it would have read still refuses (exit 2), because a scan that never opened a
file has no clean verdict about it. To keep a synthetic fixture passing, declare its identifiers
in `scripts/phi-allow-list.txt` instead, which leaves the file scanned.

## How the scan works

`pnpm phi-scan` runs the shared PHI-scan engine from `@cosyte/script-utils` with two detectors of
this repository's own, passed to it as plug-ins. The engine owns the three routes (the whole
repository, `--staged`, named paths), the walk and its union with the bytes git carries, every
refusal, this log, the allow-list grammar, the dashed SSN and email floor, and the report. A
finding is a place and a rule, never the matched value. Exit codes: 0 clean, 1 hits, 2 the scan
cannot account for something.

The sweep walks the whole repository (gitignored directories pruned) and reads every tracked file
from the index as well. `test/` and `src/` are also named as roots, so the sweep refuses if either
yields no file. Markdown is not read by the sweep or by `--staged`; a Markdown file named on the
command line is read. A symbolic link is refused on every route: under a root, in the index,
staged, or anywhere on a named path.

### The HL7 v2 field detector (`hl7-fields`)

mllp wraps HL7 v2 messages in MLLP frames (`VT 0x0B`, payload, `FS 0x1C`, `CR 0x0D`), so its
fixtures carry the PHI shapes of HL7 v2. The detector strips a BOM, every leading `VT` and a
trailing `FS` (with an optional `CR` and `LF`). It only removes framing bytes and never requires
them, so a frame with no end-block or with two start bytes is still read. It then reads the
delimiters from MSH-1 and MSH-2 (the HL7 defaults for a header-less message), splits segments,
fields, repetitions and components, and reads only the fields in the table below. Segment ids are
matched case-insensitively.

Which files are read, and how, is decided by path:

- A `.ts` source outside `src/` is a container of string literals. The HL7 runs inside its literals
  are recovered (a quote, an `\r` or `\n` escape, or a new line, then a segment id and `|`) and read
  with the same field map.
- A `.ts` source under `src/` is hand-written code and gets the engine's floor only, so the
  `@example` snippets in doc comments are not read as fixtures. The one exception is
  `src/differential/corpus.ts`, the canonical exchange corpus the package ships, which is named in
  `STRUCTURED_SCAN_SOURCES` and read as literals too. It keeps its HL7 in string literals for that
  reason.
- Any other file that is a `.hl7`, a `.bin`, or anything under `test/` (a `.txt`, `.json` or
  extensionless capture included) is read as a message when it holds a recognizable segment line
  once the frame is stripped. A non-HL7 binary blob gets the floor only.
- Everything else gets the engine's floor only.

| Category                    | Where it looks                                                                                                                                                                                                                                          | Rule                                                                                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Person names                | PID-5, -6, -9, NK1-2, -30, GT1-3, IN1-16, MRG-7, STF-3 (XPN components 1 to 3); PV1-7, -8, -9, -17, -52, PD1-4, ORC-10, -11, -12, -19, OBR-10, -16, -28, -32 to -35, OBX-16, -25, DG1-16, PR1-11, AIP-3, TXA-9, -10, -11, ROL-4 (XCN components 2 to 4) | each name token must be a `NAME` line. A single Latin initial and the degree and suffix codes (MD, JR and the rest) are skipped; a single CJK character is read. |
| Date of birth               | PID-7, NK1-16                                                                                                                                                                                                                                           | the date at `YYYYMMDD`, `YYYYMM` or `YYYY` must be a `DOB` line.                                                                                                 |
| Social Security number      | PID-19 (nine digits); PID-3 and PID-18 with identifier type `SS` or `SSN`                                                                                                                                                                               | a nine-digit value must be an `ID` line.                                                                                                                         |
| Record or account number    | PID-3, PID-18 (CX component 1)                                                                                                                                                                                                                          | a bare six to nine digit value must be an `ID` line.                                                                                                             |
| Address                     | PID-11, NK1-4, GT1-5, IN1-19 (XAD component 1)                                                                                                                                                                                                          | a `<number> <word>` street must be an `ADDR` line.                                                                                                               |
| Phone                       | PID-13, -14, NK1-5, -6, -7, GT1-6, -7                                                                                                                                                                                                                   | a number of ten or more digits with no `555` in it is a finding.                                                                                                 |
| Site-defined (`Z`) segments | every field of a segment outside the known set                                                                                                                                                                                                          | an adjacent pair of single-token name components whose tokens are not `NAME` lines, reported at the fixed place `site-defined-segment`.                          |

### The floor, and the two rules kept from before the engine (`floor`)

The engine's floor reads every file for a dashed SSN shape and for an email address at a domain no
`EMAILDOMAIN` line names. The engine clears a dashed shape that an `ID` line declares, and an
address that an `EMAIL` line declares. This repository's scanner never read those lines that way,
so the `floor` detector reports exactly what the engine cleared on those two grounds: a dashed SSN
shape is a finding wherever it is, and an email address is cleared only by its domain. The
`hl7-fields` detector reads only the `ADDR` lines for a street, and an `ADDRESS` line, which the
engine reads as the same declaration, clears nothing here.

## Documented limits

- **Free-text names.** OBX-5 and NTE narrative is read for the SSN and email shapes, not for a
  person's name. Structured name fields are the gate.
- **Identifier shapes.** A bare six to nine digit identifier is flagged until declared. An
  alphanumeric record number is not distinguishable from a synthetic prefixed one and is not
  flagged.
- **Phone.** A number with `555` anywhere in it passes, which is looser than the fictional block
  555-0100 to 555-0199.
- **Name positions.** A name in a field the table does not list, or in a non-standard component,
  can be missed.
- **Common names.** The `NAME` list holds common invented names (DOE, SMITH, JANE and the rest), so
  a real name made only of those tokens is not reported. The date of birth, SSN, identifier and
  address checks remain.
- **Literals.** A message written inline with a custom field separator is not recovered from a
  `.ts` source and gets the floor only. A run anchored on an escape ends at the first quote of any
  kind, so an apostrophe in a name cuts it. A segment split across a concatenation is read only as
  far as the first operand. A `${...}` interpolation is not read. A comment that holds `\r`, three
  word characters and a `|` is read like a fixture.

## Format

Each entry is a markdown subsection:

```
### <path>

- **Date:** <YYYY-MM-DD>
- **Reason:** <one-line justification>
- **Approved by:** <committer name>
- **Expires:** <YYYY-MM-DD or "permanent">
```

## Entries

(none yet)
