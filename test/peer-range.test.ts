import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A peer range is a promise that every version it admits works with this package. The range on
 * the optional `@cosyte/hl7` peer must therefore be one or more carets on a 0.x line joined by
 * `||`, never an open `>=` or `*`, and the caret on the line this suite installed must start no
 * higher than the version the tests ran against.
 */
const root = join(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
  peerDependencies: Record<string, string>;
};
const installed = (
  JSON.parse(
    readFileSync(join(root, "node_modules", "@cosyte", "hl7", "package.json"), "utf8"),
  ) as { version: string }
).version;

describe("the @cosyte/hl7 peer range", () => {
  it("is carets on 0.x lines, one of which starts at or below the version the tests ran against", () => {
    const range = pkg.peerDependencies["@cosyte/hl7"] ?? "";
    const carets = range.split("||").map((part) => /^\^0\.(\d+)\.(\d+)$/.exec(part.trim()));
    for (const caret of carets) {
      expect(
        caret,
        `peer range "${range}" holds a part that is not a caret on a 0.x line`,
      ).not.toBeNull();
    }
    const ran = /^0\.(\d+)\.(\d+)$/.exec(installed);
    expect(ran, `installed @cosyte/hl7 ${installed} is not on a 0.x line`).not.toBeNull();
    const sameLine = carets.find((caret) => caret?.[1] === ran?.[1]);
    expect(
      sameLine,
      `peer range "${range}" has no caret on the installed ${installed} line`,
    ).toBeDefined();
    expect(Number(sameLine?.[2])).toBeLessThanOrEqual(Number(ran?.[2]));
  });
});
