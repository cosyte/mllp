import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A peer range is a promise that every version it admits works with this package. The range on
 * the optional `@cosyte/hl7` peer must therefore be a caret on the 0.1 line that starts no lower
 * than the version this suite installed and ran against, never an open `>=` or `*`.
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
  it("is a caret on the 0.1 line that starts at or below the version the tests ran against", () => {
    const range = pkg.peerDependencies["@cosyte/hl7"];
    const floor = /^\^0\.1\.(\d+)$/.exec(range ?? "");
    expect(floor, `peer range "${String(range)}" is not a caret on the 0.1 line`).not.toBeNull();
    const ran = /^0\.1\.(\d+)$/.exec(installed);
    expect(ran, `installed @cosyte/hl7 ${installed} is not on the 0.1 line`).not.toBeNull();
    expect(Number(floor?.[1])).toBeLessThanOrEqual(Number(ran?.[1]));
  });
});
