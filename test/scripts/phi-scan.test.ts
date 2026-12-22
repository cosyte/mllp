/**
 * Tests for `scripts/phi-scan.ts`: the shared PHI-scan engine from `@cosyte/script-utils`, run with
 * this package's HL7 v2 field detector (`hl7-fields`) and its two kept floor rules (`floor`).
 *
 * What is tested here is what this repository adds: which fields are read, how an MLLP frame is
 * stripped, how a message inside a TypeScript literal is recovered, which paths get which reading,
 * the kept floor rules, and the `ADDR`-only address declaration. The engine's own machinery (the
 * walk and the index union, the refusals, `--allow-fixture`, the report) is tested in the engine's
 * package; a few cases below check that it is wired in here (a symbolic link refused on every
 * route, a starved root, a missing allow-list, the committed tree reading clean).
 *
 * NO VIOLATOR IS WRITTEN AS A LITERAL IN THIS FILE. This file is inside the scan, so every
 * identity below is assembled from parts at run time, and no segment is spelled as an id followed
 * by a field separator. Every value is invented. Each case writes into a scratch repository under
 * the system temp directory and runs the real scanner there, so nothing is left in the tree.
 *
 * MOST CASES CALL THE SCANNER'S OWN `scan` IN THIS PROCESS (`runIn`), with the repository and the
 * arguments the command would take from its working directory and argv. It is the function the
 * command runs, over the same engine, so it prints the same report and returns the same code;
 * starting Node and compiling the script once per scan was most of this file's time. The scanner is
 * still SPAWNED (`spawnScanner`) for what only a process shows: the three exit codes, each outcome
 * of `--staged`, a refused argument, a missing allow-list, a missing engine, a report that cannot be
 * written, the entry guard, and the case that bounds a scan's time. "The command and `scan` agree"
 * holds the two together.
 */

import { spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { runPhiScan } from "@cosyte/script-utils/phi-scan";
import { afterAll, describe, expect, it, vi } from "vitest";

import { scan as runScan } from "../../scripts/phi-scan.js";

const REPO_ROOT = process.cwd();
const SCANNER = join(REPO_ROOT, "scripts", "phi-scan.ts");
const ALLOW_LIST = join(REPO_ROOT, "scripts", "phi-allow-list.txt");
const OVERRIDES = join(REPO_ROOT, "phi-scan-overrides.md");
// tsx's own entry, run by this Node: `node_modules/.bin/tsx` is a shell shim on Windows.
const TSX_CLI = join(REPO_ROOT, "node_modules", "tsx", "dist", "cli.mjs");

/** Some cases spawn the scanner, and a whole-repository sweep reads every file. */
const SPAWN = 60_000;

const VT = "\u000b";
const FS = "\u001c";
const CR = "\r";

/** The HL7 field separator, kept out of the literals so no segment run is spelled here. */
const BAR = "|";

/** A segment: the id and its fields from 1, joined by the field separator. */
function seg(id: string, ...fields: string[]): string {
  return [id, ...fields].join(BAR);
}

/** A message: segments joined by the wire `CR`. */
function msg(...segments: string[]): string {
  return segments.join(CR);
}

/** One MLLP frame: `VT`, the payload, `FS CR`. */
function frame(payload: string): string {
  return VT + payload + FS + CR;
}

const MSH = seg(
  "MSH",
  "^~\\&",
  "SENDAPP",
  "SENDFAC",
  "RECVAPP",
  "RECVFAC",
  "20260101120000",
  "",
  "ADT^A01",
  "MSG1",
  "P",
  "2.5",
);

/** `n` empty fields, so a value lands at the field number it is meant for. */
function gap(n: number): string[] {
  return Array.from({ length: n }, () => "");
}

/** Invented values, none declared in the allow-list unless the name says so. */
const V = {
  fam: ["Quibble", "worth"].join(""),
  giv: ["Rosa", "linde"].join(""),
  fam2: ["Zan", "thorpe"].join(""),
  giv2: ["Meri", "beth"].join(""),
  dob: ["1962", "05", "11"].join(""),
  dob6: ["1962", "11"].join(""),
  street: ["4821", " None", "such Lane"].join(""),
  declaredOnlyByAddress: ["77", " Declared", " Only Road"].join(""),
  declaredByAddr: ["1", " Synthetic", " Way"].join(""),
  phone: ["(312)", "867-", "0000"].join(""),
  mrn: ["4821", "0933"].join(""),
  ssn9: ["412", "00", "3344"].join(""),
  dashed: ["412", "00", "3344"].join("-"),
  dashedDeclared: ["900", "00", "0001"].join("-"),
  email: ["a.patient", "clinic-records.invalid"].join("@"),
  emailDeclared: ["desk", "clinic-a.invalid"].join("@"),
} as const;

/** A PID carrying a whole undeclared identity: PID-3, PID-5, PID-7 and PID-11. */
const DIRTY_PID = seg(
  "PID",
  "1",
  "",
  `${V.mrn}^^^HOSP^MR`,
  "",
  `${V.fam}^${V.giv}`,
  "",
  V.dob,
  "F",
  "",
  "",
  `${V.street}^^Springfield`,
);

/** A PID whose every value the committed allow-list declares. */
const CLEAN_PID = seg(
  "PID",
  "1",
  "",
  "MRN12345^^^HOSP^MR",
  "",
  "Doe^John^Q",
  "",
  "19800115",
  "M",
  "",
  "",
  "123 Main St^^Boston^MA^02101",
  "",
  "^PRN^PH^^^617^5550123",
);

// The engine's sentence for each rule, and the two detectors' names.
const NAME = "person name not declared synthetic in the allow-list";
const DOB = "date of birth not declared synthetic in the allow-list";
const ADDRESS = "address not declared synthetic in the allow-list";
const PHONE = "phone number outside the fictional block 555-0100 to 555-0199";
const IDENT = "identifier not declared synthetic in the allow-list";
const SSN = "Social Security number not declared synthetic in the allow-list";

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const scratch: string[] = [];

afterAll(() => {
  for (const d of scratch) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): void {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", shell: false });
  expect(r.status, r.stderr).toBe(0);
}

/**
 * A scratch repository the scanner treats as its root: the committed allow-list plus any extra
 * lines, the override log, and one tracked file under each of `src/` and `test/`, since the scanner
 * refuses a sweep in which either root yields nothing. `realpathSync` because the scanner roots
 * everything at the working directory, which the operating system reports with links resolved
 * (macOS keeps the temp directory behind `/var`, a link).
 */
function makeRepo(extraAllow: readonly string[] = []): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), "mllp-phi-scan-")));
  scratch.push(d);
  git(d, ["init", "-q"]);
  mkdirSync(join(d, "scripts"));
  mkdirSync(join(d, "src"));
  mkdirSync(join(d, "test"));
  writeFileSync(
    join(d, "scripts", "phi-allow-list.txt"),
    `${readFileSync(ALLOW_LIST, "utf8")}\n${extraAllow.join("\n")}\n`,
  );
  copyFileSync(OVERRIDES, join(d, "phi-scan-overrides.md"));
  writeFileSync(join(d, "src", "index.ts"), "export const version = 1;\n");
  writeFileSync(join(d, "test", "smoke.test.ts"), "export const smoke = true;\n");
  git(d, ["add", "."]);
  git(d, [
    "-c",
    "user.name=scan",
    "-c",
    "user.email=scan@example.com",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-q",
    "-m",
    "seed",
  ]);
  return d;
}

/** Write a file at a repository-relative path. */
function put(repo: string, rel: string, content: string | Buffer): void {
  const abs = join(repo, ...rel.split("/"));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

/** Run the scanner the way `pnpm phi-scan` does (tsx), with the repository as its root. */
function spawnScanner(cwd: string, args: string[], script = SCANNER): RunResult {
  const r = spawnSync(process.execPath, [TSX_CLI, script, ...args], {
    cwd,
    encoding: "utf8",
    shell: false,
  });
  return { code: r.status ?? -1, stdout: r.stdout, stderr: r.stderr };
}

/** Run the same scan over a repository in this process, and take what it prints to each stream. */
function runIn(repoRoot: string, argv: string[]): RunResult {
  const printed = { stdout: "", stderr: "" };
  const spies = (["stdout", "stderr"] as const).map((name) =>
    vi.spyOn(process[name], "write").mockImplementation((chunk) => {
      printed[name] += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      return true;
    }),
  );
  try {
    return { code: runScan(runPhiScan, { repoRoot, argv }), ...printed };
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

/** Write one file into a fresh scratch repository and scan it by name. */
function scanOne(rel: string, content: string | Buffer, extraAllow: readonly string[] = []) {
  const repo = makeRepo(extraAllow);
  put(repo, rel, content);
  return runIn(repo, [rel]);
}

/**
 * How many findings a report carries at one place under one rule, from one detector or any. A
 * finding line reads `  segment=<place> line <n> (<sentence>, detector <name>)`.
 */
function count(r: RunResult, place: string, sentence: string, detector?: string): number {
  return r.stderr
    .split("\n")
    .filter(
      (line) =>
        line.startsWith(`  segment=${place} `) &&
        line.includes(`(${sentence}`) &&
        (detector === undefined || line.includes(`detector ${detector}`)),
    ).length;
}

/** The finding lines of a report. */
function findings(r: RunResult): string[] {
  return r.stderr.split("\n").filter((line) => line.startsWith("  segment="));
}

/** The values `DIRTY_PID` carries. */
const DIRTY_VALUES = [V.mrn, V.fam, V.giv, V.dob, V.street];

/**
 * A refused run reports nothing it read: no file header of a report (`HIT:`), no finding line, and
 * none of the values behind the refused path, on either stream.
 */
function expectNoReport(r: RunResult, label: string): void {
  const out = `${r.stdout}\n${r.stderr}`;
  expect(out, label).not.toMatch(/HIT:/);
  expect(findings(r), label).toEqual([]);
  for (const v of DIRTY_VALUES) expect(out.toLowerCase(), label).not.toContain(v.toLowerCase());
}

describe("phi-scan: synthetic and declared content passes", { timeout: SPAWN }, () => {
  it("passes a message whose every value is declared, bare and framed", () => {
    const repo = makeRepo();
    put(repo, "test/clean.hl7", msg(MSH, CLEAN_PID));
    put(repo, "test/clean.frame.bin", frame(msg(MSH, CLEAN_PID)));
    const r = runIn(repo, ["test/clean.hl7", "test/clean.frame.bin"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("OK: no hits");
  });

  it("reads the committed tree clean", () => {
    const all = spawnScanner(REPO_ROOT, []);
    expect(all.code, all.stderr).toBe(0);
    expect(all.stdout).toContain("OK: no hits");
  });
});

describe("phi-scan: the command and `scan` agree", { timeout: SPAWN }, () => {
  /** A scratch repository holding one violation, staged. */
  function dirtyRepo(): string {
    const repo = makeRepo();
    put(repo, "test/dirty.hl7", msg(MSH, DIRTY_PID));
    git(repo, ["add", "test/dirty.hl7"]);
    return repo;
  }

  it.each([
    ["a clean sweep", 0, []],
    ["a clean stage", 0, ["--staged"]],
    ["hits on the sweep", 1, []],
    ["hits in the pre-commit route", 1, ["--staged"]],
    ["hits in a named path", 1, ["test/dirty.hl7"]],
    ["a named path that does not exist", 2, ["test/absent.hl7"]],
  ])("%s exits %i, byte for byte the same", (_, code, args) => {
    const repo = code === 1 ? dirtyRepo() : makeRepo();
    const spawned = spawnScanner(repo, args);
    expect(spawned.code, spawned.stderr).toBe(code);
    expect(spawned).toEqual(runIn(repo, args));
  });

  it("refuses at 2, never 1, when the engine is not installed", () => {
    const repo = dirtyRepo();
    // Empty, and there so that Bun looks no further: with no such directory it installs the package.
    mkdirSync(join(repo, "node_modules"));
    put(repo, "package.json", '{ "type": "module" }\n');
    const script = join(repo, "scripts", "phi-scan.ts");
    copyFileSync(SCANNER, script);
    const r = spawnScanner(repo, [], script);
    expect(r.code, r.stderr).toBe(2);
    expect(r.stderr).toContain("the scan failed and did not complete");
    expectNoReport(r, "no engine");
  });

  // The script decides whether it is the command by comparing paths. If it decided wrongly it would
  // scan nothing and exit 0, which is "clean", so each other way to name it runs over a violation.
  //
  // Skipped on Deno, where neither way reaches the comparison: Deno looks for the engine beside the
  // link and does not find it, and will not start a file named without its extension.
  it.skipIf("Deno" in globalThis)("still scans when it is started through a symbolic link", () => {
    const repo = dirtyRepo();
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "mllp-phi-link-")));
    scratch.push(dir);
    const link = join(dir, "linked-phi-scan.ts");
    symlinkSync(SCANNER, link);
    const r = spawnScanner(repo, [], link);
    expect(r.code, r.stderr).toBe(1);
    expect(r.stderr).toContain("HIT: test/dirty.hl7");
    expect(r).toEqual(runIn(repo, []));
  });

  it.skipIf("Deno" in globalThis)(
    "still scans when it is started by its path without the extension",
    () => {
      const repo = dirtyRepo();
      const r = spawnScanner(repo, [], SCANNER.replace(/\.ts$/, ""));
      expect(r.code, r.stderr).toBe(1);
      expect(r.stderr).toContain("HIT: test/dirty.hl7");
      expect(r).toEqual(runIn(repo, []));
    },
  );

  it("carries nothing from one scan into the next, the ADDR lines included", () => {
    const repo = makeRepo();
    const allow = join(repo, "scripts", "phi-allow-list.txt");
    const before = readFileSync(allow, "utf8");
    put(repo, "test/addr.hl7", msg(MSH, seg("PID", "1", ...gap(9), `${V.declaredByAddr}^^X`)));
    const first = runIn(repo, []);
    expect(first.code, first.stderr).toBe(1);
    expect(count(first, "PID-11", ADDRESS)).toBe(1);
    writeFileSync(allow, `${before}\nADDR ${V.declaredByAddr}\n`);
    expect(runIn(repo, []).code).toBe(0);
    writeFileSync(allow, before);
    expect(runIn(repo, [])).toEqual(first);
  });
});

describe(
  "phi-scan: the MLLP frame is stripped before the message is read",
  { timeout: SPAWN },
  () => {
    it("reads the identity inside a well-formed frame", () => {
      const r = scanOne("test/one.frame.bin", frame(msg(MSH, DIRTY_PID)));
      expect(r.code, r.stderr).toBe(1);
      expect(count(r, "PID-3", IDENT)).toBe(1);
      expect(count(r, "PID-5", NAME)).toBe(2);
      expect(count(r, "PID-7", DOB)).toBe(1);
      expect(count(r, "PID-11", ADDRESS)).toBe(1);
    });

    it("is not bypassed by a missing end-block, a doubled start byte, or a second frame", () => {
      const repo = makeRepo();
      put(repo, "test/no-end.frame.bin", VT + msg(MSH, DIRTY_PID));
      put(repo, "test/double.frame.bin", VT + VT + msg(MSH, DIRTY_PID) + FS + CR);
      put(repo, "test/two.frame.bin", frame(msg(MSH, CLEAN_PID)) + frame(msg(MSH, DIRTY_PID)));
      for (const rel of ["test/no-end.frame.bin", "test/double.frame.bin", "test/two.frame.bin"]) {
        const r = runIn(repo, [rel]);
        expect(r.code, `${rel}: ${r.stderr}`).toBe(1);
        expect(count(r, "PID-5", NAME), rel).toBe(2);
        expect(count(r, "PID-7", DOB), rel).toBe(1);
      }
    });

    it("reads a segment split across two frames, and names a fixed place for it", () => {
      // The second frame's bytes open with the tail of a PID, so its first field is not a segment
      // id. The site-defined backstop reads the name pair there, and the place it names is fixed,
      // never built from the text it read.
      const split =
        frame(msg(MSH, seg("PID", "1", ""))) +
        frame(seg(`${V.mrn}^^^H^MR`, "", `${V.fam}^${V.giv}`));
      const r = scanOne("test/split.frame.bin", split);
      expect(r.code, r.stderr).toBe(1);
      expect(count(r, "site-defined-segment", NAME)).toBe(2);
      expect(r.stderr).not.toContain(V.mrn);
    });

    it("reads HL7 escape sequences inside a framed name as separators", () => {
      const escaped = seg("PID", "1", "", "", "", `${V.fam.slice(0, 4)}\\T\\${V.fam.slice(4)}^Doe`);
      const r = scanOne("test/escaped.frame.bin", frame(msg(MSH, escaped)));
      expect(r.code, r.stderr).toBe(1);
      expect(count(r, "PID-5", NAME)).toBe(2);
    });

    it("gives a non-HL7 binary blob the floor only, with no false positive", () => {
      const repo = makeRepo();
      put(repo, "test/noise.bin", Buffer.from([0, 1, 2, 255, 254, 0x0b, 0x1c, 0x0d, 9]));
      const clean = runIn(repo, ["test/noise.bin"]);
      expect(clean.code, clean.stderr).toBe(0);
      put(
        repo,
        "test/noise-ssn.bin",
        Buffer.concat([Buffer.from([0, 255]), Buffer.from(` ${V.dashed} `), Buffer.from([0])]),
      );
      const dirty = runIn(repo, ["test/noise-ssn.bin"]);
      expect(dirty.code, dirty.stderr).toBe(1);
      expect(count(dirty, "(ssn)", "dashed SSN pattern")).toBe(1);
    });
  },
);

describe("phi-scan: which files are read as a message", { timeout: SPAWN }, () => {
  it("reads a capture under test/ whatever its extension", () => {
    const repo = makeRepo();
    put(repo, "test/captures/capture.txt", msg(MSH, DIRTY_PID));
    put(repo, "test/captures/capture", frame(msg(MSH, DIRTY_PID)));
    put(repo, "test/captures/capture.json", `{"m":1}\n${DIRTY_PID}\n`);
    for (const rel of [
      "test/captures/capture.txt",
      "test/captures/capture",
      "test/captures/capture.json",
    ]) {
      const r = runIn(repo, [rel]);
      expect(r.code, `${rel}: ${r.stderr}`).toBe(1);
      expect(count(r, "PID-5", NAME), rel).toBe(2);
    }
  });

  it("reads a .hl7 or .bin file anywhere, and any other file outside test/ for the floor only", () => {
    const repo = makeRepo();
    put(repo, "fixture.hl7", msg(MSH, DIRTY_PID));
    put(repo, "lib/thing.bin", frame(msg(MSH, DIRTY_PID)));
    put(repo, "notes.txt", msg(MSH, DIRTY_PID));
    put(repo, "src/notes.txt", msg(MSH, DIRTY_PID));
    expect(count(runIn(repo, ["fixture.hl7"]), "PID-5", NAME)).toBe(2);
    expect(count(runIn(repo, ["lib/thing.bin"]), "PID-5", NAME)).toBe(2);
    expect(runIn(repo, ["notes.txt"]).code).toBe(0);
    expect(runIn(repo, ["src/notes.txt"]).code).toBe(0);
  });

  it("reads a header-less message, a lowercase segment id and custom delimiters", () => {
    const repo = makeRepo();
    put(repo, "test/headerless.hl7", msg(seg("EVN", "A01", "20260101"), DIRTY_PID));
    put(repo, "test/lower.hl7", msg(MSH, `pid${DIRTY_PID.slice(3)}`));
    const custom = [
      ["MSH", "$~\\&", "A", "B", "C", "D", "20260101", "", "ADT$A01", "M", "P", "2.5"].join("#"),
      ["PID", "1", "", `${V.mrn}$$$H$MR`, "", `${V.fam}$${V.giv}`, "", V.dob].join("#"),
    ].join(CR);
    put(repo, "test/custom.hl7", custom);
    for (const rel of ["test/headerless.hl7", "test/lower.hl7", "test/custom.hl7"]) {
      const r = runIn(repo, [rel]);
      expect(r.code, `${rel}: ${r.stderr}`).toBe(1);
      expect(count(r, "PID-5", NAME), rel).toBe(2);
      expect(count(r, "PID-3", IDENT), rel).toBe(1);
    }
  });

  it("reads an indented segment with the field map, whatever the case of its id", () => {
    // The header search skips leading whitespace, so an indented message is read. The segment
    // reader must skip it too, or an indented PID is taken for a site-defined segment and only its
    // adjacent name pair is read. That site-defined read stays as well (the next case).
    const repo = makeRepo();
    put(repo, "test/indented.hl7", msg(MSH, `  ${DIRTY_PID}`));
    put(repo, "test/indented-lower.hl7", msg(`  ${MSH}`, `\tpid${DIRTY_PID.slice(3)}`));
    for (const rel of ["test/indented.hl7", "test/indented-lower.hl7"]) {
      const r = runIn(repo, [rel]);
      expect(r.code, `${rel}: ${r.stderr}`).toBe(1);
      expect(count(r, "PID-5", NAME), rel).toBe(2);
      expect(count(r, "PID-7", DOB), rel).toBe(1);
      expect(count(r, "PID-3", IDENT), rel).toBe(1);
      expect(count(r, "PID-11", ADDRESS), rel).toBe(1);
      expect(count(r, "site-defined-segment", NAME), rel).toBe(2);
    }
  });

  it("still gives an indented line the site-defined read, a header included", () => {
    // Before the field map read an indented segment, every indented line, an indented header
    // among them, was read as a site-defined segment. That read is kept, so nothing it caught is
    // lost: a name pair in an indented OBX-5, and one in an indented header's MSH-3.
    const pair = `${V.fam}^${V.giv}`;
    const repo = makeRepo();
    put(repo, "test/indented-obx.hl7", msg(MSH, `  ${seg("OBX", "1", "ST", "X", "", pair)}`));
    put(repo, "test/indented-msh.hl7", msg(`  ${seg("MSH", "^~\\&", pair, "F")}`, seg("PID", "1")));
    for (const rel of ["test/indented-obx.hl7", "test/indented-msh.hl7"]) {
      const r = runIn(repo, [rel]);
      expect(r.code, `${rel}: ${r.stderr}`).toBe(1);
      expect(count(r, "site-defined-segment", NAME), rel).toBe(2);
    }
  });

  it("reads a segment behind any leading whitespace, not only spaces and tabs", () => {
    const repo = makeRepo();
    const leads = { bom: "\uFEFF", vt: "\u000b", ff: "\f", nbsp: "\u00a0" } as const;
    for (const [name, lead] of Object.entries(leads)) {
      const rel = `test/lead-${name}.hl7`;
      put(repo, rel, msg(MSH, seg("EVN", "A01"), `${lead}${DIRTY_PID}`));
      const r = runIn(repo, [rel]);
      expect(r.code, `${rel}: ${r.stderr}`).toBe(1);
      expect(count(r, "PID-5", NAME), rel).toBe(2);
      expect(count(r, "PID-7", DOB), rel).toBe(1);
      expect(count(r, "PID-3", IDENT), rel).toBe(1);
    }
  });
});

describe("phi-scan: the field map", { timeout: SPAWN }, () => {
  it("reads every person-name field, XPN from component 1 and XCN from component 2", () => {
    const xpn = `${V.fam}^${V.giv}`;
    const xcn = `DR1^${V.fam2}^${V.giv2}`;
    const r = scanOne(
      "test/names.hl7",
      msg(
        MSH,
        seg("PID", "1", "", "", "", xpn, xpn, "", "", xpn),
        seg("NK1", "1", xpn, ...gap(27), xpn),
        seg("GT1", "1", "", xpn),
        seg("IN1", "1", ...gap(14), xpn),
        seg("MRG", "M1", ...gap(5), xpn),
        seg("STF", "S1", "", xpn),
        seg("PV1", "1", ...gap(5), xcn, xcn, xcn, ...gap(7), xcn),
        seg("PD1", "", "", "", xcn),
        seg("ORC", "NW", ...gap(8), xcn, xcn, xcn),
        seg("OBR", "1", ...gap(8), xcn, ...gap(5), xcn),
        seg("OBX", "1", ...gap(14), xcn),
        seg("DG1", "1", ...gap(14), xcn),
        seg("PR1", "1", ...gap(9), xcn),
        seg("AIP", "1", "", xcn),
        seg("TXA", "1", ...gap(7), xcn, xcn, xcn),
        seg("ROL", "1", "", "", xcn),
      ),
    );
    expect(r.code, r.stderr).toBe(1);
    const places = [
      "PID-5",
      "PID-6",
      "PID-9",
      "NK1-2",
      "NK1-30",
      "GT1-3",
      "IN1-16",
      "MRG-7",
      "STF-3",
      "PV1-7",
      "PV1-8",
      "PV1-9",
      "PV1-17",
      "PD1-4",
      "ORC-10",
      "ORC-11",
      "ORC-12",
      "OBR-10",
      "OBR-16",
      "OBX-16",
      "DG1-16",
      "PR1-11",
      "AIP-3",
      "TXA-9",
      "TXA-10",
      "TXA-11",
      "ROL-4",
    ];
    for (const place of places) expect(count(r, place, NAME, "hl7-fields"), place).toBe(2);
  });

  it("skips a middle initial, a degree and a declared name", () => {
    const r = scanOne(
      "test/initial.hl7",
      msg(MSH, seg("PID", "1", "", "", "", "Doe^John^Q^^DR^MD")),
    );
    expect(r.code, r.stderr).toBe(0);
  });

  it("reads a name pair in a site-defined segment, and a declared pair passes", () => {
    const dirty = scanOne("test/z.hl7", msg(MSH, seg("ZPD", "1", `${V.fam}^${V.giv}`)));
    expect(count(dirty, "site-defined-segment", NAME)).toBe(2);
    const clean = scanOne("test/z.hl7", msg(MSH, seg("ZPD", "1", "Doe^Jane")));
    expect(clean.code, clean.stderr).toBe(0);
  });

  it("reads a date of birth at eight, six and four digits, and skips an impossible one", () => {
    const r = scanOne(
      "test/dob.hl7",
      msg(
        MSH,
        seg("PID", "1", ...gap(5), V.dob),
        seg("NK1", "1", ...gap(14), V.dob6),
        seg("PID", "2", ...gap(5), "1958"),
        seg("PID", "3", ...gap(5), "19621345"),
        seg("PID", "4", ...gap(5), "19800115"),
      ),
    );
    expect(count(r, "PID-7", DOB)).toBe(2);
    expect(count(r, "NK1-16", DOB)).toBe(1);
  });

  it("reads a street on every address field", () => {
    const street = `${V.street}^^Springfield`;
    const r = scanOne(
      "test/address.hl7",
      msg(
        MSH,
        seg("PID", "1", ...gap(9), street),
        seg("NK1", "1", "", "", street),
        seg("GT1", "1", "", "", "", street),
        seg("IN1", "1", ...gap(17), `${street}~123 Main St`),
      ),
    );
    for (const place of ["PID-11", "NK1-4", "GT1-5", "IN1-19"]) {
      expect(count(r, place, ADDRESS), place).toBe(1);
    }
  });

  it("reads a phone with no 555 on every phone field", () => {
    const r = scanOne(
      "test/phone.hl7",
      msg(
        MSH,
        seg("PID", "1", ...gap(11), V.phone, "(312)555-0101"),
        seg("NK1", "1", "", "", "", V.phone, V.phone, V.phone),
        seg("GT1", "1", ...gap(4), V.phone, V.phone),
      ),
    );
    for (const place of ["PID-13", "NK1-5", "NK1-6", "NK1-7", "GT1-6", "GT1-7"]) {
      expect(count(r, place, PHONE), place).toBe(1);
    }
    expect(count(r, "PID-14", PHONE)).toBe(0);
  });

  it("reads a bare numeric identifier, an SS-typed identifier and a nine-digit PID-19", () => {
    const r = scanOne(
      "test/ids.hl7",
      msg(
        MSH,
        seg(
          "PID",
          "1",
          "",
          `${V.mrn}^^^H^MR~${V.ssn9}^^^SSA^SS~${V.ssn9}^^^SSA^SSN~XYZ^^^SSA^SS~900000001^^^H^MR`,
          ...gap(14),
          V.mrn,
          V.ssn9,
        ),
      ),
    );
    expect(count(r, "PID-3", IDENT)).toBe(1);
    expect(count(r, "PID-3", SSN)).toBe(2);
    expect(count(r, "PID-18", IDENT)).toBe(1);
    expect(count(r, "PID-19", SSN)).toBe(1);
  });
});

describe(
  "phi-scan: the floor, and the floor rules kept from before the engine",
  { timeout: SPAWN },
  () => {
    it("reads a dashed SSN and an undeclared email in free text", () => {
      const r = scanOne(
        "test/free.hl7",
        msg(MSH, seg("OBX", "1", "TX", "", "", `ssn ${V.dashed}`), seg("NTE", "1", "", V.email)),
      );
      expect(r.code, r.stderr).toBe(1);
      expect(count(r, "(ssn)", "dashed SSN pattern")).toBe(1);
      expect(count(r, "(email)", "email with non-test domain")).toBe(1);
    });

    it("still reports a dashed SSN an ID line declares, from the floor detector", () => {
      const allow = [`ID ${V.dashedDeclared}`];
      const r = scanOne("test/declared-ssn.txt", `note ${V.dashedDeclared}\n`, allow);
      expect(r.code, r.stderr).toBe(1);
      expect(count(r, "(ssn)", SSN, "floor")).toBe(1);
    });

    it("still reports an address an EMAIL line declares, in every file or the one it names", () => {
      const global = scanOne("test/mail.txt", `write ${V.emailDeclared}\n`, [
        `EMAIL ${V.emailDeclared}`,
      ]);
      expect(global.code, global.stderr).toBe(1);
      expect(count(global, "(email)", "email address not declared synthetic", "floor")).toBe(1);
      const scoped = scanOne("test/mail.txt", `write ${V.emailDeclared}\n`, [
        `EMAIL test/mail.txt ${V.emailDeclared}`,
      ]);
      expect(scoped.code, scoped.stderr).toBe(1);
      expect(count(scoped, "(email)", "email address not declared synthetic", "floor")).toBe(1);
    });

    it("clears an address at an EMAILDOMAIN domain", () => {
      const r = scanOne("test/mail.txt", `write ${["someone", "example.com"].join("@")}\n`);
      expect(r.code, r.stderr).toBe(0);
    });

    it("clears a street an ADDR line declares and not one only an ADDRESS line declares", () => {
      const allow = [`ADDR ${V.declaredByAddr}`, `ADDRESS ${V.declaredOnlyByAddress}`];
      const r = scanOne(
        "test/addr.hl7",
        msg(
          MSH,
          seg("PID", "1", ...gap(9), `${V.declaredByAddr}^^X`),
          seg("NK1", "1", "", "", `${V.declaredOnlyByAddress}^^X`),
        ),
        allow,
      );
      expect(r.code, r.stderr).toBe(1);
      expect(count(r, "PID-11", ADDRESS)).toBe(0);
      expect(count(r, "NK1-4", ADDRESS)).toBe(1);
    });
  },
);

describe(
  "phi-scan: a finding names the place and the rule, never the value",
  { timeout: SPAWN },
  () => {
    it("prints none of the values it found", () => {
      const r = scanOne(
        "test/all.hl7",
        msg(
          MSH,
          seg(
            "PID",
            "1",
            "",
            `${V.mrn}^^^H^MR`,
            "",
            `${V.fam}^${V.giv}`,
            "",
            V.dob,
            ...gap(3),
            V.street,
            "",
            V.phone,
            ...gap(4),
            V.ssn9,
          ),
          seg("ZPD", "1", `${V.fam2}^${V.giv2}`),
          seg("OBX", "1", "TX", "", "", `${V.dashed} ${V.email}`),
        ),
      );
      expect(r.code, r.stderr).toBe(1);
      expect(findings(r).length).toBeGreaterThan(8);
      for (const v of [
        V.mrn,
        V.fam,
        V.giv,
        V.fam2,
        V.giv2,
        V.dob,
        V.street,
        V.phone,
        V.ssn9,
        V.dashed,
        V.email,
      ]) {
        expect(r.stderr.toLowerCase()).not.toContain(v.toLowerCase());
      }
    });
  },
);

describe("phi-scan: HL7 inside a TypeScript source", { timeout: SPAWN }, () => {
  const q = JSON.stringify;

  it("reads a segment in a string literal, and a second one behind an escaped CR", () => {
    const source = [
      `export const a = ${q(DIRTY_PID)};`,
      `export const b = ${q(msg(MSH, seg("NK1", "1", `${V.fam2}^${V.giv2}`)))};`,
      "",
    ].join("\n");
    const r = scanOne("test/embedded.test.ts", source);
    expect(r.code, r.stderr).toBe(1);
    expect(count(r, "PID-5", NAME)).toBe(2);
    expect(count(r, "PID-7", DOB)).toBe(1);
    expect(count(r, "NK1-2", NAME)).toBe(2);
  });

  it("reads a segment on its own line of a template literal", () => {
    const source = [
      "export const m = `" + MSH.replaceAll("\\", "\\\\"),
      `${DIRTY_PID}\`;`,
      "",
    ].join("\n");
    const r = scanOne("test/template.test.ts", source);
    expect(count(r, "PID-5", NAME)).toBe(2);
  });

  it("does not read prose or an interpolation as a value", () => {
    const ip = (name: string): string => ["$", "{", name, "}"].join("");
    const interpolated = seg("PID", "1", "", ip("mrn"), "", `${ip("family")}^${ip("given")}`);
    const source = [
      "// ack-from-hl7 and net.createConnection are not segments",
      `export const t = \`${interpolated}\`;`,
      "",
    ].join("\n");
    const r = scanOne("test/prose.test.ts", source);
    expect(r.code, r.stderr).toBe(0);
  });

  it("keeps a name with an apostrophe whole inside a double-quoted literal", () => {
    const pid = seg("PID", "1", "", "", "", `O'${V.fam}^${V.giv}`, "", V.dob);
    const r = scanOne("test/apostrophe.test.ts", `export const p = ${q(pid)};\n`);
    expect(count(r, "PID-7", DOB)).toBe(1);
  });

  it("gives src/ the floor only, and the shipped corpus module the field map too", () => {
    const repo = makeRepo();
    const source = `export const p = ${q(DIRTY_PID)};\nexport const s = ${q(V.dashed)};\n`;
    put(repo, "src/framing/example.ts", source);
    put(repo, "src/differential/corpus.ts", source);
    const plain = runIn(repo, ["src/framing/example.ts"]);
    expect(plain.code, plain.stderr).toBe(1);
    expect(count(plain, "PID-5", NAME)).toBe(0);
    expect(count(plain, "(ssn)", "dashed SSN pattern")).toBe(1);
    const corpus = runIn(repo, ["src/differential/corpus.ts"]);
    expect(count(corpus, "PID-5", NAME)).toBe(2);
    expect(count(corpus, "PID-7", DOB)).toBe(1);
  });

  it("reads a script outside src/ with the field map", () => {
    const r = scanOne("scripts/tool.ts", `const p = ${q(DIRTY_PID)};\n`);
    expect(count(r, "PID-5", NAME)).toBe(2);
  });

  it("keeps the committed corpus module in string literals, which the recovery reads", () => {
    const source = readFileSync(join(REPO_ROOT, "src", "differential", "corpus.ts"), "utf8");
    expect(source).toContain(`"MSH${BAR}`);
    expect(source).toContain(`"PID${BAR}`);
  });
});

describe("phi-scan: the engine's refusals reach this repository", { timeout: SPAWN }, () => {
  it("refuses a named symbolic link on every spelling, and never prints where it points", () => {
    const repo = makeRepo();
    put(repo, "test/fixtures/target.hl7", msg(MSH, DIRTY_PID));
    symlinkSync("target.hl7", join(repo, "test", "fixtures", "link.hl7"));
    symlinkSync("fixtures", join(repo, "test", "linkdir"));
    const spellings = [
      "test/fixtures/link.hl7",
      "./test/fixtures/link.hl7",
      "test/fixtures/./link.hl7",
      "test/../test/fixtures/link.hl7",
      join(repo, "test", "fixtures", "link.hl7"),
      "test/linkdir/target.hl7",
      "test/linkdir/../fixtures/target.hl7",
    ];
    for (const spelling of spellings) {
      const r = runIn(repo, [spelling]);
      expect(r.code, `${spelling}: ${r.stderr}`).toBe(2);
      expect(r.stderr, spelling).toContain("symbolic link");
      expectNoReport(r, spelling);
    }
    const control = runIn(repo, ["test/fixtures/target.hl7"]);
    expect(control.code, control.stderr).toBe(1);
  });

  it("refuses a link under a root on the sweep and on the staged route", () => {
    const repo = makeRepo();
    put(repo, "elsewhere.hl7", msg(MSH, DIRTY_PID));
    symlinkSync(join("..", "elsewhere.hl7"), join(repo, "test", "leak.hl7"));
    const all = spawnScanner(repo, []);
    expect(all.code, all.stderr).toBe(2);
    expect(all.stderr).toContain("test/leak.hl7");
    expectNoReport(all, "sweep");
    git(repo, ["add", "test/leak.hl7"]);
    const staged = spawnScanner(repo, ["--staged"]);
    expect(staged.code, staged.stderr).toBe(2);
    expect(staged.stderr).toContain("test/leak.hl7");
    expectNoReport(staged, "staged");
  });

  it("reads a staged file on the staged route", () => {
    const repo = makeRepo();
    put(repo, "test/staged.hl7", msg(MSH, DIRTY_PID));
    git(repo, ["add", "test/staged.hl7"]);
    const r = spawnScanner(repo, ["--staged"]);
    expect(r.code, r.stderr).toBe(1);
    expect(count(r, "PID-5", NAME)).toBe(2);
  });

  it("refuses a sweep in which test/ yields no file", () => {
    const repo = makeRepo();
    git(repo, ["rm", "-q", "test/smoke.test.ts"]);
    const r = runIn(repo, []);
    expect(r.code, r.stderr).toBe(2);
    expect(r.stderr).toContain("test");
  });

  it("refuses at 2, never 1, when the allow-list is missing", () => {
    const repo = makeRepo();
    rmSync(join(repo, "scripts", "phi-allow-list.txt"));
    put(repo, "test/clean.hl7", msg(MSH, CLEAN_PID));
    const r = spawnScanner(repo, ["test/clean.hl7"]);
    expect(r.code, r.stderr).toBe(2);
  });

  it("refuses at 2, never 1, when the report cannot be written", async () => {
    // The reading end of the report's pipe is closed before the scanner writes, so its write fails
    // the way a full disk fails it. Uncaught, that failure took the runtime's exit 1, which says
    // hits were found.
    const repo = makeRepo();
    put(repo, "test/clean.hl7", msg(MSH, CLEAN_PID));
    put(repo, "test/dirty.hl7", msg(MSH, DIRTY_PID));
    for (const [rel, closed] of [
      ["test/clean.hl7", "stdout"],
      ["test/dirty.hl7", "stderr"],
    ] as const) {
      const child = spawn(process.execPath, [TSX_CLI, SCANNER, rel], {
        cwd: repo,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child[closed].destroy();
      const other = closed === "stdout" ? child.stderr : child.stdout;
      let said = "";
      other.setEncoding("utf8");
      other.on("data", (chunk: string) => {
        said += chunk;
      });
      const code = await new Promise<number | null>((resolve) => {
        child.on("close", (c) => {
          resolve(c);
        });
      });
      expect(code, `${rel}: ${said}`).toBe(2);
    }
  });

  it("refuses an --allow-fixture the override log does not record", () => {
    const repo = makeRepo();
    put(repo, "test/dirty.hl7", msg(MSH, DIRTY_PID));
    const r = spawnScanner(repo, ["--allow-fixture", "test/dirty.hl7"]);
    expect(r.code, r.stderr).toBe(2);
    expect(r.stderr).toContain("phi-scan-overrides.md");
    expectNoReport(r, "allow-fixture");
  });
});

describe("phi-scan: a finding's line", { timeout: SPAWN }, () => {
  it("counts CR, LF and CR LF as line breaks, so a CR-only HL7 file reports the segment's line", () => {
    const allow = [`ID ${V.dashedDeclared}`];
    const note = seg("NTE", "1", "", `ssn ${V.dashedDeclared}`);
    for (const [name, text] of [
      ["cr", msg(MSH, CLEAN_PID, note)],
      ["lf", [MSH, CLEAN_PID, note].join("\n")],
      ["crlf", [MSH, CLEAN_PID, note].join("\r\n")],
    ] as const) {
      const r = scanOne(`test/${name}.hl7`, text, allow);
      expect(r.code, r.stderr).toBe(1);
      expect(
        findings(r).filter((f) => f.includes("detector floor")),
        name,
      ).toEqual([`  segment=(ssn) line 3 (${SSN}, detector floor)`]);
    }
  });

  // Measured before the line starts were indexed: each finding and each segment run recovered
  // from a source counted the line breaks from the start of the file, and 30,000 lines took 73 s
  // where the scanner the engine replaced took 0.5 s. The bound is generous, so a slow runner
  // passes and a quadratic count does not.
  it("reads 30,000 lines of declared segments in a source within the bound", () => {
    const body = `${Array.from({ length: 30_000 }, () => `  "${CLEAN_PID}",`).join("\n")}\n`;
    const started = performance.now();
    const repo = makeRepo();
    put(repo, "test/many.test.ts", `export const lines = [\n${body}];\n`);
    const r = spawnScanner(repo, ["test/many.test.ts"]);
    expect(r.code, r.stderr).toBe(0);
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});

describe("phi-scan: a start that names no script file still scans", { timeout: 60_000 }, () => {
  // The script asks `process.argv[1]` whether it is the command. In each start below that names no
  // file, so the answer has to be yes: a no exits 0 with nothing scanned, which reads as clean.
  const startRoots: string[] = [];

  afterAll(() => {
    for (const root of startRoots) rmSync(root, { recursive: true, force: true });
  });

  /** Start tsx with `args` in a repository that holds this scanner, its engine and one violator. */
  function startOverViolator(
    args: readonly string[],
    input = "",
  ): { code: number | null; stdout: string; stderr: string } {
    const root = mkdtempSync(join(realpathSync(tmpdir()), "phi-scan-start-"));
    startRoots.push(root);
    // A folder with the script's name, which `scripts/phi-scan` then names in place of the script.
    for (const folder of ["scripts/phi-scan", "src", "test/fixtures", "docs-content"]) {
      mkdirSync(join(root, folder), { recursive: true });
    }
    for (const name of ["package.json", "scripts/phi-scan.ts", "scripts/phi-allow-list.txt"]) {
      copyFileSync(join(process.cwd(), name), join(root, name));
    }
    symlinkSync(join(process.cwd(), "node_modules"), join(root, "node_modules"), "junction");
    const files = {
      ".gitignore": "node_modules\n",
      "README.md": "# Placeholder\n",
      "docs-content/page.md": "# Placeholder\n",
      "src/ordinary.ts": "export const answer = 42;\n",
      "test/fixtures/ordinary.txt": "placeholder\n",
      "test/importer.ts": 'import "../scripts/phi-scan.ts";\n',
      "test/violator.ts": `export const id = "${["123", "45", "6789"].join("-")}";\n`,
    };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
    const identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    for (const step of [
      ["init", "-q"],
      ["add", "."],
      [...identity, "-c", "commit.gpgsign=false", "commit", "-qm", "base"],
    ]) {
      const done = spawnSync("git", step, { cwd: root, encoding: "utf8" });
      expect(done.status, done.stderr).toBe(0);
    }
    const tsx = join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
    const run = spawnSync(process.execPath, [tsx, ...args], {
      cwd: root,
      encoding: "utf8",
      input,
      timeout: 30_000,
    });
    return { code: run.status, stdout: run.stdout, stderr: run.stderr };
  }

  function expectReport(run: { code: number | null; stdout: string; stderr: string }): void {
    expect(run.code, `${run.stdout}${run.stderr}`).toBe(1);
    expect(run.stderr).toContain("HIT: test/violator.ts");
  }

  // Skipped on Deno, which will not start a folder's name.
  it.skipIf("Deno" in globalThis)(
    "by its name without the extension, beside a folder of that name",
    () => {
      expectReport(startOverViolator(["scripts/phi-scan"]));
    },
  );

  // Skipped on Bun and Deno, where tsx given no argument never reads its standard input.
  it.skipIf("Deno" in globalThis || process.versions["bun"] !== undefined)(
    "from standard input, with no argument",
    () => {
      const source = readFileSync(join(process.cwd(), "scripts", "phi-scan.ts"), "utf8");
      expectReport(startOverViolator([], source));
    },
  );

  // Skipped on Deno, which does not load the module: it ignores `--import` beside `-e`, and it has no
  // `import()` in the inline script it runs for tsx.
  it.skipIf("Deno" in globalThis)("by --import, ahead of an inline script", () => {
    expectReport(startOverViolator(["--import", "./scripts/phi-scan.ts", "-e", "0"]));
  });

  it.skipIf("Deno" in globalThis)("by an import() in an inline script", () => {
    expectReport(startOverViolator(["-e", 'import("./scripts/phi-scan.ts")']));
  });

  it("but scans nothing when another script file imports it", () => {
    const run = startOverViolator(["test/importer.ts"]);
    expect(run.code, run.stderr).toBe(0);
    // Node may warn here about tsx itself, so only the scanner's own output is looked for.
    expect(run.stdout + run.stderr).not.toContain("[phi-scan]");
  });
});
