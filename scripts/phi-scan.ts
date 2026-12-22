#!/usr/bin/env tsx
/**
 * `pnpm phi-scan`: the shared PHI-scan engine from `@cosyte/script-utils`, with this package's
 * HL7 v2 field detector and two floor rules handed to it as plug-ins.
 *
 * The engine owns the machinery: argument parsing and the three modes (`pnpm phi-scan`,
 * `--staged`, named paths), the walk and its union with the bytes git carries, every refusal (a
 * symbolic link anywhere on a named path or under a root, an unmerged or non-regular index entry,
 * a starved root, an unread target), `--allow-fixture` and the override log, the allow-list
 * grammar, the cross-cutting dashed SSN and email floor, and the report. A finding is a place and
 * a rule, and the engine prints its own sentence for the rule, so no matched text reaches a report.
 *
 *   pnpm phi-scan                         the whole repository, gitignored directories pruned
 *   pnpm phi-scan --staged                the staged files (the pre-commit hook)
 *   pnpm phi-scan <path>...               the named files
 *   --allow-fixture <path>                withdraw one path, logged in phi-scan-overrides.md
 *
 * Exit codes: 0 clean, 1 hits, 2 the scan cannot account for something.
 *
 * ===========================================================================
 * WHAT THIS REPOSITORY ADDS TO THE ENGINE
 * ===========================================================================
 *
 * 1. THE HL7 v2 FIELD DETECTOR (`hl7-fields`). An MLLP fixture is an HL7 v2 message in a frame
 *    (`VT` + payload + `FS CR`). The detector strips the frame bytes, reads the delimiters from
 *    MSH-1 and MSH-2, splits segments, fields, repetitions and components, and inspects only the
 *    fields that carry each PHI category (the maps below). A segment outside the known set, such
 *    as a site-defined `Z` segment, gets a backstop: an adjacent pair of single-token name-shaped
 *    components is read as a name. Which files get which reading is decided by path, as before:
 *
 *      - a `.ts` source outside `src/` is a container of string literals: the HL7 runs inside its
 *        literals are recovered (`extractEmbeddedHl7`) and read with the same field map;
 *      - a `.ts` source under `src/` is hand-written code and gets the engine's floor only, except
 *        `src/differential/corpus.ts`, the canonical exchange corpus the package ships, which is
 *        read as literals too;
 *      - any other file that is a `.hl7`, a `.bin`, or anything under `test/`, and that holds a
 *        recognizable segment line once the frame is stripped, is read as a message;
 *      - everything else gets the engine's floor only.
 *
 * 2. TWO FLOOR RULES THIS REPOSITORY'S SCANNER HELD, KEPT (`floor`). The engine clears a dashed
 *    Social Security number shape that an `ID` line declares, and an email address that an
 *    `EMAIL` line declares. This repository's scanner never read either kind of line that way: a
 *    dashed shape was a finding wherever it sat, and an address was a finding unless its domain
 *    was an `EMAILDOMAIN`. The floor detector reports exactly what the engine cleared on those two
 *    grounds, so the union is the old reading and nothing is reported twice.
 *
 * 3. AN `ADDRESS` LINE CLEARS NOTHING HERE. This allow-list declares a street with `ADDR`, which
 *    the engine also reads. The engine reads `ADDRESS` as the same declaration; this repository's
 *    scanner did not, so the address check reads only the `ADDR` lines, lower-cased, as before.
 *
 * A detector here is the plug-in form: each finding is a declared place and a rule from the
 * engine's set, with no field that could carry the value it matched.
 */

import { readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

// Types only, erased at run time. The engine itself is loaded by the dynamic import at the bottom
// of this file, inside the backstop, so a missing engine refuses at 2 rather than exiting 1.
import type {
  AllowList,
  PhiDetector,
  PhiDetectorInput,
  PhiFinding,
  PhiRule,
  PhiScanConfig,
} from "@cosyte/script-utils/phi-scan";

// The roots `all` mode walks. `.` is the whole repository (gitignored directories pruned); `test`
// and `src` are listed as well so each must yield a file of its own, and an emptied one refuses
// rather than being vouched for by the rest of the tree.
const SCAN_ROOTS: readonly string[] = [".", "test", "src"];

/**
 * Sources under `src/` that are a shipped fixture corpus rather than hand-written code, and so get
 * the embedded-literal reading on top of the floor every `src/` file gets. One path, named: an
 * extension cannot tell a file whose HL7 literals are the product from one whose literals are an
 * illustration in a doc comment. A file listed here keeps its HL7 in string literals.
 */
const STRUCTURED_SCAN_SOURCES: ReadonlySet<string> = new Set(["src/differential/corpus.ts"]);

// Person-name fields keyed by segment id. XPN fields carry family in component 1 (`Doe^John`);
// XCN fields carry an id in component 1 and the family and given in components 2 and 3
// (`ATTEND^Smith^Jane`). Read the wrong components and every provider name slips through.
const XPN_NAME_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PID: [5, 6, 9], // patient name, mother's maiden name, alias
  NK1: [2, 30], // next-of-kin name, contact person name
  GT1: [3], // guarantor name
  IN1: [16], // insured's name
  MRG: [7], // prior patient name
  STF: [3], // staff name
};
const XCN_NAME_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PV1: [7, 8, 9, 17, 52], // attending, referring, consulting, admitting, other provider
  PD1: [4], // patient primary care provider
  ORC: [10, 11, 12, 19], // entered by, verified by, ordering provider, action by
  OBR: [10, 16, 28, 32, 33, 34, 35], // collector, ordering provider, copies-to, interpreters
  OBX: [16, 25], // responsible observer, performing organization medical director
  DG1: [16], // diagnosing clinician
  PR1: [11], // procedure practitioner
  AIP: [3], // scheduled personnel
  TXA: [9, 10, 11], // originator, assigned authenticator, transcriptionist
  ROL: [4], // role person
};
const DOB_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PID: [7], // patient date of birth
  NK1: [16], // next-of-kin date of birth
};
const ADDRESS_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PID: [11], // patient address
  NK1: [4], // next-of-kin address
  GT1: [5], // guarantor address
  IN1: [19], // insured's address
};
const PHONE_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PID: [13, 14], // home and business phone
  NK1: [5, 6, 7], // phone, business phone, contact phone
  GT1: [6, 7], // guarantor phone
};
// CX identifier lists. Component 1 is the id; component 5 is the identifier type code.
const CX_ID_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PID: [3, 18], // patient identifier list, account number
};
// Plain SSN fields (HL7 type ST, a bare number, not a CX list).
const SSN_ST_FIELDS: Readonly<Record<string, readonly number[]>> = {
  PID: [19], // SSN number, patient
};

// Name-type, degree, suffix and prefix codes: extracted alongside real name tokens and skipped.
const NAME_NOISE_TOKENS = new Set<string>([
  "MD",
  "DO",
  "DR",
  "MR",
  "MRS",
  "MS",
  "JR",
  "SR",
  "II",
  "III",
  "IV",
  "RN",
  "NP",
  "PA",
  "PHD",
  "DDS",
  "DMD",
  "ESQ",
  "PROF",
  "FNP",
  "APRN",
]);

// Standard HL7 v2 segment ids. A segment id not in this set (a `Z` site-defined segment, or
// anything unrecognized) has no known field schema, so it gets the unknown-segment backstop.
const KNOWN_SEGMENTS = new Set<string>([
  "MSH",
  "MSA",
  "EVN",
  "ERR",
  "SFT",
  "PID",
  "PD1",
  "MRG",
  "PV1",
  "PV2",
  "PDA",
  "PDC",
  "PEO",
  "DB1",
  "NK1",
  "GT1",
  "IN1",
  "IN2",
  "IN3",
  "ACC",
  "AL1",
  "DG1",
  "PRB",
  "IAM",
  "FAM",
  "GOL",
  "PR1",
  "OBR",
  "OBX",
  "ORC",
  "SPM",
  "TQ1",
  "TQ2",
  "NTE",
  "UB1",
  "UB2",
  "FT1",
  "RXA",
  "RXC",
  "RXD",
  "RXE",
  "RXG",
  "RXO",
  "RXR",
  "RXV",
  "SCH",
  "AIG",
  "AIL",
  "AIP",
  "AIS",
  "ARQ",
  "APR",
  "RGS",
  "TXA",
  "MFE",
  "MFI",
  "MFA",
  "MCP",
  "LDP",
  "LCH",
  "LOC",
  "LRL",
  "LCC",
  "ROL",
  "STF",
  "PRA",
  "EDU",
  "CER",
  "CTD",
  "CTI",
  "ORG",
  "PRC",
  "PRD",
  "QAK",
  "QPD",
  "QRF",
  "QRI",
  "QID",
  "RDF",
  "RDT",
  "DSC",
  "DSP",
  "EQL",
  "OMC",
  "FHS",
  "BHS",
  "BTS",
  "FTS",
  "CSR",
  "CSP",
  "CSS",
]);

/**
 * The one place a finding in a segment with no field schema names. The segment id and field
 * number there come from the file, so neither is a place the detector can declare before reading
 * it, and the field id is given up for this fixed name.
 */
const SITE_DEFINED_PLACE = "site-defined-segment";

/** Every place the HL7 detector may name, declared before any file is read. */
const HL7_PLACES: readonly string[] = [
  ...new Set<string>([
    ...[
      XPN_NAME_FIELDS,
      XCN_NAME_FIELDS,
      DOB_FIELDS,
      ADDRESS_FIELDS,
      PHONE_FIELDS,
      CX_ID_FIELDS,
      SSN_ST_FIELDS,
    ].flatMap((map) =>
      Object.entries(map).flatMap(([seg, fields]) => fields.map((f) => `${seg}-${String(f)}`)),
    ),
    SITE_DEFINED_PLACE,
  ]),
];

interface Delimiters {
  field: string;
  component: string;
  repetition: string;
  escape: string;
}

/** What the field checks read from the allow-list. */
interface Declared {
  names: ReadonlySet<string>;
  dobs: ReadonlySet<string>;
  ids: ReadonlySet<string>;
  /** The `ADDR` lines only, lower-cased. See the banner. */
  addresses: ReadonlySet<string>;
}

/**
 * Record one finding: the field id and the engine's rule name. Deliberately no value parameter: a
 * check that cannot be handed the token cannot pass it on.
 */
type Raise = (place: string, rule: PhiRule) => void;

// ---------------------------------------------------------------------------
// Path rules
// ---------------------------------------------------------------------------

/** A path under `test/`, or the root's own path, except Markdown. */
function isTestPath(relPath: string): boolean {
  return (relPath === "test" || relPath.startsWith("test/")) && !relPath.endsWith(".md");
}

/** A path under `src/`, or the root's own path, except Markdown. */
function isSrcPath(relPath: string): boolean {
  return (relPath === "src" || relPath.startsWith("src/")) && !relPath.endsWith(".md");
}

/** A `.ts` source: never a document, a container of literals. */
function isTypeScriptSource(relPath: string): boolean {
  return relPath.endsWith(".ts");
}

// ---------------------------------------------------------------------------
// MLLP frame and HL7 v2 structure
// ---------------------------------------------------------------------------

/**
 * Strip the MLLP frame: a BOM, every leading `VT` start-block byte, and a trailing `FS` end-block
 * with an optional `CR` and `LF`. It only removes framing bytes and never gates the scan on their
 * presence, so a frame with no end-block, or with two start bytes, is still read. A frame byte in
 * the middle of a payload (a second frame in one file) stays where it is: segments are split on
 * `CR` and `LF`, so it clings to one segment while every other segment is read.
 */
function unwrapMllpFrame(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/^\u000b+/, "")
    .replace(/\u001c\r?\n?$/, "");
}

// A line is a segment when it starts with a three-character id followed by a delimiter that is
// not a letter, a digit or a space. Case-insensitive, as the lenient parser is.
const SEGMENT_LINE_RE = /^([A-Za-z][A-Za-z0-9]{2})([^A-Za-z0-9\s])/;

/** The header segment line (MSH, FHS or BHS), if the message has one. */
function findHeaderLine(text: string): string | undefined {
  for (const raw of unwrapMllpFrame(text).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/^[\s]*/, "");
    const m = SEGMENT_LINE_RE.exec(line);
    if (m?.[1] !== undefined) {
      const id = m[1].toUpperCase();
      if (id === "MSH" || id === "FHS" || id === "BHS") return line;
    }
  }
  return undefined;
}

/**
 * Whether a file is read as a message: it is fixture-like (a `.hl7`, a `.bin`, or any file under
 * `test/`, whatever its extension, so a capture saved as `.txt`, `.json` or with no extension is
 * read) and it holds a recognizable segment line once the frame is stripped. A header-less message
 * qualifies. A fixture-like file with no segment line, such as a non-HL7 binary blob, gets the
 * engine's floor only.
 */
function looksLikeHl7(text: string, relPath: string): boolean {
  const isFixtureLike = relPath.endsWith(".hl7") || relPath.endsWith(".bin") || isTestPath(relPath);
  if (!isFixtureLike) return false;
  if (findHeaderLine(text) !== undefined) return true;
  return unwrapMllpFrame(text)
    .split(/\r\n|\r|\n/)
    .some((raw) => SEGMENT_LINE_RE.test(raw.replace(/^[\s]*/, "")));
}

/**
 * Resolve the message delimiters from the header segment: MSH-1 is the character after the id,
 * MSH-2 supplies the component, repetition and escape characters. A header-less message takes the
 * HL7 defaults (`|^~\&`).
 */
function detectDelimiters(text: string): Delimiters {
  const header = findHeaderLine(text);
  if (header === undefined) {
    return { field: "|", component: "^", repetition: "~", escape: "\\" };
  }
  const field = header.charAt(3) || "|";
  let enc = "";
  for (let i = 4; i < header.length && header.charAt(i) !== field; i += 1) enc += header.charAt(i);
  return {
    field,
    component: enc.charAt(0) || "^",
    repetition: enc.charAt(1) || "~",
    escape: enc.charAt(2) || "\\",
  };
}

/**
 * One segment's fields (index 0 is the segment id), the one-based line it is on, and, for a line
 * with leading whitespace, its fields as read with that whitespace kept.
 */
interface SegmentAt {
  elems: string[];
  line: number;
  indented: string[] | null;
}

/**
 * Split a message into segments, each with the line it starts on. Leading whitespace is dropped,
 * as the header search and the segment-line test drop it, so an indented segment is read by its id.
 * Such a line also keeps its fields as read with the whitespace in place, which made it a
 * site-defined segment before, so that reading is not lost.
 */
function splitSegments(
  text: string,
  d: Delimiters,
  lineOf: (index: number) => number,
): SegmentAt[] {
  const out: SegmentAt[] = [];
  unwrapMllpFrame(text)
    .split(/\r\n|\r|\n/)
    .forEach((raw, index) => {
      const kept = raw.trimEnd();
      const s = kept.trimStart();
      if (s.length === 0) return;
      out.push({
        elems: s.split(d.field),
        line: lineOf(index),
        indented: s === kept ? null : kept.split(d.field),
      });
    });
  return out;
}

/** Field N of a segment (one-based HL7 field position, non-MSH offset). */
function fieldAt(elems: string[], n: number): string {
  return elems[n] ?? "";
}

/** Escape-aware, Unicode-aware name tokenizer. */
function nameTokens(value: string, d: Delimiters): string[] {
  // An HL7 escape sequence (`\F\`, `\S\`, `\T\`, `\Xhh\` and the rest) stands for a delimiter, not
  // a name character, so it splits the value.
  const esc = d.escape.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const noEsc = value.replace(new RegExp(`${esc}[^${esc}]*${esc}`, "g"), " ");
  const out: string[] = [];
  for (const raw of noEsc.split(/[^\p{L}]+/u)) {
    if (raw.length === 0) continue;
    if (!/\p{L}/u.test(raw)) continue;
    // A single Latin letter is a middle initial; a single CJK ideograph, kana or hangul is a name.
    const isCjk = /[぀-ヿ㐀-鿿가-힯]/u.test(raw);
    if (raw.length < 2 && !isCjk) continue;
    out.push(raw);
  }
  return out;
}

function isNameToken(tok: string): boolean {
  return !NAME_NOISE_TOKENS.has(tok.toUpperCase());
}

// ---------------------------------------------------------------------------
// Category checks
// ---------------------------------------------------------------------------

function checkNameField(
  place: string,
  value: string,
  familyIdx: number,
  d: Delimiters,
  names: ReadonlySet<string>,
  hit: Raise,
): void {
  if (value.length === 0) return;
  for (const rep of value.split(d.repetition)) {
    const comps = rep.split(d.component);
    // Family, given and middle, relative to the type's family index.
    for (const off of [0, 1, 2]) {
      const comp = comps[familyIdx + off];
      if (comp === undefined || comp.length === 0) continue;
      for (const tok of nameTokens(comp, d)) {
        if (!isNameToken(tok)) continue;
        if (!names.has(tok.toUpperCase())) hit(place, "name");
      }
    }
  }
}

function normalizeDob(value: string): string | null {
  const digits = value.replace(/\D/g, "");
  if (digits.length >= 8) {
    const d = digits.slice(0, 8);
    const month = Number(d.slice(4, 6));
    const day = Number(d.slice(6, 8));
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return d;
  }
  if (/^\d{6}$/.test(digits)) {
    // YYYYMM, a valid HL7 partial date of birth.
    const month = Number(digits.slice(4, 6));
    if (month < 1 || month > 12) return null;
    return digits;
  }
  if (/^\d{4}$/.test(digits)) return digits; // year only
  return null;
}

function checkDobField(
  place: string,
  value: string,
  d: Delimiters,
  dobs: ReadonlySet<string>,
  hit: Raise,
): void {
  for (const rep of value.split(d.repetition)) {
    const dob = normalizeDob(rep.split(d.component)[0] ?? rep);
    if (dob === null) continue;
    if (!dobs.has(dob)) hit(place, "birth-date");
  }
}

function checkAddressField(
  place: string,
  value: string,
  d: Delimiters,
  addresses: ReadonlySet<string>,
  hit: Raise,
): void {
  for (const rep of value.split(d.repetition)) {
    const street = (rep.split(d.component)[0] ?? "").trim();
    // A street line: a house number and at least one word (`123 Main St`).
    if (!/^\d+\s+\p{L}/u.test(street)) continue;
    if (!addresses.has(street.toLowerCase())) hit(place, "address");
  }
}

function checkPhoneField(place: string, value: string, d: Delimiters, hit: Raise): void {
  for (const rep of value.split(d.repetition)) {
    const digits = rep.replace(/\D/g, "");
    // A dialable number has ten or more digits; one that carries `555` anywhere passes. That is
    // looser than the fictional block 555-0100 to 555-0199, and every number it flags is outside
    // the block, which is what the engine's sentence for the rule says.
    if (digits.length >= 10 && !digits.includes("555")) hit(place, "phone");
  }
}

function checkCxField(
  place: string,
  value: string,
  d: Delimiters,
  ids: ReadonlySet<string>,
  hit: Raise,
): void {
  for (const rep of value.split(d.repetition)) {
    const comps = rep.split(d.component);
    const id = (comps[0] ?? "").trim();
    const typeCode = (comps[4] ?? "").trim().toUpperCase();
    if (id.length === 0) continue;
    const idUpper = id.toUpperCase();
    if (typeCode === "SS" || typeCode === "SSN") {
      if (/^\d{9}$/.test(id) && !ids.has(idUpper)) hit(place, "ssn");
      continue;
    }
    // A bare six to nine digit identifier is the shape of a real record or account number.
    if (/^\d{6,9}$/.test(id) && !ids.has(idUpper)) hit(place, "identifier");
  }
}

function checkSsnStField(place: string, value: string, ids: ReadonlySet<string>, hit: Raise): void {
  const digits = value.replace(/\D/g, "");
  if (/^\d{9}$/.test(digits) && !ids.has(digits.toUpperCase())) hit(place, "ssn");
}

/**
 * A segment with no known field schema: within each field, an adjacent pair of single-token
 * name-shaped components (`Johnson^Maya`) whose tokens are not declared is a name. Only for unknown
 * segments: known segments carry `CODE^Description^System` triples this would misread.
 */
function checkUnknownSegment(
  elems: string[],
  d: Delimiters,
  names: ReadonlySet<string>,
  hit: Raise,
): void {
  for (let f = 1; f < elems.length; f += 1) {
    const field = elems[f] ?? "";
    for (const rep of field.split(d.repetition)) {
      const singleToken = rep.split(d.component).map((c) => {
        const toks = nameTokens(c, d).filter(isNameToken);
        return toks.length === 1 && toks[0] !== undefined ? toks[0] : null;
      });
      for (let c = 0; c + 1 < singleToken.length; c += 1) {
        const a = singleToken[c];
        const b = singleToken[c + 1];
        if (a === null || a === undefined || b === null || b === undefined) continue;
        for (const tok of [a, b]) {
          if (!names.has(tok.toUpperCase())) hit(SITE_DEFINED_PLACE, "name");
        }
      }
    }
  }
}

/** Read one message's segments with the field maps, raising each finding at its line. */
function scanHl7(
  text: string,
  lineOf: (index: number) => number,
  declared: Declared,
  out: PhiFinding[],
): void {
  const d = detectDelimiters(text);
  for (const { elems, line, indented } of splitSegments(text, d, lineOf)) {
    const hit: Raise = (place, rule) => {
      out.push({ place, rule, line });
    };
    // An indented line, whatever its id, a header's included, also gets the site-defined read it
    // got before its id was read past the whitespace.
    if (indented !== null) checkUnknownSegment(indented, d, declared.names, hit);
    const segId = (elems[0] ?? "").toUpperCase();
    if (segId.length === 0) continue;
    // A header segment carries routing metadata and the delimiters, and no PHI field.
    if (segId === "MSH" || segId === "FHS" || segId === "BHS") continue;
    if (!KNOWN_SEGMENTS.has(segId)) {
      // An indented line has had this read above.
      if (indented === null) checkUnknownSegment(elems, d, declared.names, hit);
      continue;
    }
    const at = (f: number): string => `${segId}-${String(f)}`;
    for (const f of XPN_NAME_FIELDS[segId] ?? []) {
      checkNameField(at(f), fieldAt(elems, f), 0, d, declared.names, hit);
    }
    for (const f of XCN_NAME_FIELDS[segId] ?? []) {
      checkNameField(at(f), fieldAt(elems, f), 1, d, declared.names, hit);
    }
    for (const f of DOB_FIELDS[segId] ?? []) {
      checkDobField(at(f), fieldAt(elems, f), d, declared.dobs, hit);
    }
    for (const f of ADDRESS_FIELDS[segId] ?? []) {
      checkAddressField(at(f), fieldAt(elems, f), d, declared.addresses, hit);
    }
    for (const f of PHONE_FIELDS[segId] ?? []) {
      checkPhoneField(at(f), fieldAt(elems, f), d, hit);
    }
    for (const f of CX_ID_FIELDS[segId] ?? []) {
      checkCxField(at(f), fieldAt(elems, f), d, declared.ids, hit);
    }
    for (const f of SSN_ST_FIELDS[segId] ?? []) {
      checkSsnStField(at(f), fieldAt(elems, f), declared.ids, hit);
    }
  }
}

// ---------------------------------------------------------------------------
// HL7 embedded in a TypeScript source
// ---------------------------------------------------------------------------

/**
 * A segment run inside a string literal. Capture 1 is the anchor, capture 2 the segment id. The
 * anchor is an opening quote of any kind, an `\r` or `\n` escape (several segments written into one
 * literal), or a real newline (a multi-line template literal), then optional spaces or tabs, then a
 * three-character id and a `|`.
 *
 * The `|` keeps prose and identifiers out (`ack-from-hl7`, `net.createConnection`), but it does not
 * make a recovered run a real segment: a comment holding `\r`, three word characters and a `|` is
 * read like a fixture. What this costs, stated:
 *
 *   - a message written inline with a custom field separator is not recovered, and gets the floor
 *     only (a file that is such a message is read in full);
 *   - a run anchored on an escape ends at the first quote of any kind, so an apostrophe in a name
 *     cuts it; a run anchored on a quote ends only at that same quote;
 *   - a segment split across a concatenation is read only as far as the first operand.
 */
const EMBEDDED_SEGMENT_RE = /(["'`]|\\r|\\n|\n)[ \t]*([A-Za-z][A-Za-z0-9]{2})\|/g;

/** The segment runs recovered from one source, and the one-based line each starts on. */
interface Embedded {
  message: string;
  lines: number[];
}

/**
 * The one-based line of an offset in `text`, as a function. A line ends at `CR LF`, `CR` or `LF`,
 * the three breaks the segment reader splits on, so a CR-only HL7 file reports the segment's line
 * rather than line 1. The line starts are found once per text and binary-searched: counting from
 * the start on every call made a 30,000-line file take over a minute.
 */
function lineIndex(text: string): (offset: number) => number {
  const starts = [0];
  for (const m of text.matchAll(/\r\n|\r|\n/g)) starts.push(m.index + m[0].length);
  return (offset) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
}

/**
 * Recover the HL7 segments embedded in a TypeScript source as one message (segments joined by
 * `CR`). TypeScript escapes are resolved because HL7 sees the resolved bytes: `\\` becomes one
 * backslash, and `\"`, `\'`, `` \` `` and `\t` their characters. `\r` and `\n` end a run, since in
 * HL7 they separate segments. A `${...}` interpolation becomes `_`, which no check reads as a name,
 * a date or an identifier: a static scan cannot know a runtime value.
 */
function extractEmbeddedHl7(source: string): Embedded {
  const segments: string[] = [];
  const lines: number[] = [];
  const re = new RegExp(EMBEDDED_SEGMENT_RE.source, "g");
  const lineOf = lineIndex(source);
  let m: RegExpExecArray | null;
  while ((m = re.exec(source)) !== null) {
    const anchor = m[1];
    const id = m[2];
    if (anchor === undefined || id === undefined) continue;
    const closer = anchor === '"' || anchor === "'" || anchor === "`" ? anchor : null;
    const start = m.index + m[0].length - id.length - 1;
    let i = start;
    let out = "";
    while (i < source.length) {
      const c = source[i];
      if (c === undefined) break;
      if (c === "\n" || c === "\r") break;
      if (closer === null ? c === '"' || c === "'" || c === "`" : c === closer) break;
      if (c === "\\") {
        const n = source[i + 1];
        if (n === "r" || n === "n") break;
        if (n === "\\") {
          out += "\\";
          i += 2;
          continue;
        }
        if (n === '"' || n === "'" || n === "`") {
          out += n;
          i += 2;
          continue;
        }
        if (n === "t") {
          out += "\t";
          i += 2;
          continue;
        }
        out += c;
        i += 1;
        continue;
      }
      out += c;
      i += 1;
    }
    if (out.length > 0) {
      segments.push(out.replace(/\$\{[^}]*\}/g, "_"));
      lines.push(lineOf(start));
    }
    // Only ever forward, so no source can keep this loop from ending.
    if (i > re.lastIndex) re.lastIndex = i;
  }
  return { message: segments.join("\r"), lines };
}

// ---------------------------------------------------------------------------
// The allow-list, where this file reads it differently from the engine
// ---------------------------------------------------------------------------

/**
 * The `ADDR` lines, lower-cased: the one tag this detector reads itself (see the banner). A missing
 * or unreadable allow-list is left to the engine, which refuses it.
 */
function readAddrLines(repoRoot: string): Set<string> {
  const out = new Set<string>();
  let raw: string;
  try {
    raw = readFileSync(join(repoRoot, "scripts", "phi-allow-list.txt"), "utf8");
  } catch {
    return out;
  }
  for (const lineRaw of raw.split(/\r?\n/)) {
    const line = lineRaw.trim();
    if (line.length === 0 || line.startsWith("#")) continue;
    const sp = line.indexOf(" ");
    if (sp < 0) continue;
    const value = line.slice(sp + 1).trim();
    if (line.slice(0, sp) === "ADDR" && value.length > 0) out.add(value.toLowerCase());
  }
  return out;
}

// ---------------------------------------------------------------------------
// The two plug-ins
// ---------------------------------------------------------------------------

/** The HL7 v2 field detector, over the `ADDR` lines of the allow-list. */
const hl7Detector = (addresses: ReadonlySet<string>): PhiDetector => ({
  name: "hl7-fields",
  places: HL7_PLACES,
  detect({ path, text, allow }: PhiDetectorInput): readonly PhiFinding[] {
    const declared: Declared = {
      names: allow.names,
      dobs: allow.dobs,
      ids: allow.ids,
      addresses,
    };
    const out: PhiFinding[] = [];
    if (isTypeScriptSource(path)) {
      // `src/` is hand-written code and gets the floor only, except the shipped corpus module.
      if (!isSrcPath(path) || STRUCTURED_SCAN_SOURCES.has(path)) {
        const embedded = extractEmbeddedHl7(text);
        if (embedded.message.length > 0) {
          scanHl7(embedded.message, (index) => embedded.lines[index] ?? 1, declared, out);
        }
      }
      return out;
    }
    if (looksLikeHl7(text, path)) scanHl7(text, (index) => index + 1, declared, out);
    return out;
  },
});

/** The dashed Social Security number shape the engine's floor reads. */
const DASHED_SSN = /\b\d{3}-\d{2}-\d{4}\b/g;

/** The email pattern the engine's floor uses, so a match here is a match there. */
const EMAIL_SHAPE = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;

/** The engine's reading of an address: the match extended back over the run before it. */
function withRunBefore(text: string, index: number, matched: string): string {
  let start = index;
  while (/[\w.%+-]/.test(text.charAt(start - 1))) start -= 1;
  return text.slice(start, index) + matched;
}

/** Whether the engine's floor clears a dashed shape: an `ID` line declares it, either spelling. */
function engineClearsSsn(value: string, allow: AllowList): boolean {
  return allow.ids.has(value.toUpperCase()) || allow.ids.has(value.replace(/\D/g, ""));
}

/**
 * The floor rules this repository held, kept: a dashed Social Security number shape is a finding
 * even when an `ID` line declares it, and an email address at a domain no `EMAILDOMAIN` line names
 * is a finding even when an `EMAIL` line declares it. Each is reported here only when the engine
 * cleared it, so no occurrence is reported twice.
 */
const FLOOR_DETECTOR: PhiDetector = {
  name: "floor",
  places: ["(ssn)", "(email)"],
  detect({ path, text, allow }: PhiDetectorInput): readonly PhiFinding[] {
    const out: PhiFinding[] = [];
    const lineOf = lineIndex(text);
    for (const m of text.matchAll(DASHED_SSN)) {
      if (!engineClearsSsn(m[0], allow)) continue;
      out.push({ place: "(ssn)", rule: "ssn", line: lineOf(m.index) });
    }
    for (const m of text.matchAll(EMAIL_SHAPE)) {
      if (allow.emailDomains.has((m[1] ?? "").toLowerCase())) continue;
      const address = withRunBefore(text, m.index, m[0]).toLowerCase();
      if (!allow.emails.has(address) && allow.fileEmails.get(path)?.has(address) !== true) continue;
      out.push({ place: "(email)", rule: "email", line: lineOf(m.index) });
    }
    return out;
  },
};

// ---------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------

/** The engine's entry point, handed in so this file never loads it outside the backstop. */
type Engine = (config: PhiScanConfig) => number;

/**
 * One whole scan with this repository's axes: the engine prints its report and this returns the exit
 * code. It keeps nothing between calls, so the gate's own test can run many scans in one process.
 * The command passes no options; a test names the repository to scan and the arguments, which
 * otherwise come from the process.
 *
 * @param runPhiScan - The engine's entry point.
 * @param options - The repository root and arguments, when not the process's own.
 * @returns 0 clean, 1 hits found, 2 refusal or invocation error.
 * @example
 * scan(runPhiScan, { repoRoot: "/tmp/scratch", argv: ["--staged"] });
 */
export function scan(
  runPhiScan: Engine,
  options: Pick<PhiScanConfig, "repoRoot" | "argv"> = {},
): number {
  return runPhiScan({
    ...options,
    exitCodes: { clean: 0, hits: 1, refuse: 2 },
    scanRoots: SCAN_ROOTS,
    // The pre-commit hook reads every staged file but Markdown, as the sweep does.
    isStagedReadable: (relPath) => !relPath.endsWith(".md"),
    detectors: [hl7Detector(readAddrLines(options.repoRoot ?? process.cwd())), FLOOR_DETECTOR],
  });
}

// EXIT 1 IS RESERVED FOR HITS, so nothing may reach node's default handler: an uncaught throw
// exits 1. The engine turns every state it anticipates into a refusal at 2; this is the backstop
// for the rest. The engine is loaded here rather than by a static import, so an engine that is not
// installed refuses at 2 too. A promise chain rather than a top-level `await`, so the file also
// runs where tsx compiles it as CommonJS. The code is set on `process.exitCode` rather than passed
// to `process.exit`, which can end the process before a long report written to a pipe is flushed.
function refuseOnFailure(err: unknown): number {
  process.stderr.write(
    `[phi-scan] the scan failed and did not complete: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  return 2;
}

// A write the report cannot make (a closed pipe, a full disk) fails as an `'error'` event on the
// stream, and with no listener the runtime exits 1. The run cannot say the report reached its
// reader, so it refuses at 2. Under Node and Deno the event arrives after the code below is set
// from the scan's result; under Bun it arrives before, so the final code reads the flag too.
let reportFailed = false;
function refuseOnWriteFailure(stream: NodeJS.WriteStream, name: string): void {
  stream.on("error", (err: Error) => {
    reportFailed = true;
    process.exitCode = 2;
    if (stream !== process.stderr) {
      process.stderr.write(
        `[phi-scan] the report could not be written to ${name}: ${err.message}\n`,
      );
    }
  });
}
/**
 * Whether this script is the command, rather than a module that a test or another script imports.
 * The answer is no only when `process.argv[1]` is a file other than this one, as it is in a test
 * runner's worker. A start that names no file, such as standard input or `node --import`, runs it:
 * a scan nobody asked for is seen, and one that did not run would exit 0, which reads as clean.
 */
function invokedAsCommand(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return true;
  try {
    if (!statSync(entry).isFile()) return true;
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
}

if (invokedAsCommand()) {
  refuseOnWriteFailure(process.stdout, "stdout");
  refuseOnWriteFailure(process.stderr, "stderr");
  void import("@cosyte/script-utils/phi-scan")
    .then(({ runPhiScan }) => scan(runPhiScan))
    .catch(refuseOnFailure)
    .then((exitCode) => {
      process.exitCode = reportFailed ? 2 : exitCode;
    });
}
