#!/usr/bin/env node
/**
 * A load of the built package, the way a consumer imports it: every entry point in `exports`, once
 * through `import` and once through `require`, by the package's own name. Run it after
 * `pnpm build`. It exits 1 naming the entry and the module system that did not load, and 0 after
 * printing one line per entry that did.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const require = createRequire(import.meta.url);

const entries = Object.keys(pkg.exports).filter((key) => key !== "./package.json");
let failed = false;
for (const key of entries) {
  const specifier = key === "." ? pkg.name : `${pkg.name}/${key.slice(2)}`;
  for (const [system, load] of [
    ["esm", () => import(specifier)],
    ["cjs", async () => require(specifier)],
  ]) {
    try {
      const loaded = await load();
      if (Object.keys(loaded).length === 0) throw new Error("it exports nothing");
      console.log(`smoke: ${specifier} (${system}) loads`);
    } catch (error) {
      failed = true;
      const reason = error instanceof Error ? error.message : String(error);
      console.error(`smoke: ${specifier} (${system}) did not load: ${reason}`);
    }
  }
}
process.exit(failed ? 1 : 0);
