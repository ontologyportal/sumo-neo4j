import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { init, Session, Source } from "sigmakee/sdk";

await init({
  module_or_path: await readFile(fileURLToPath(import.meta.resolve("sigmakee/engine_bg.wasm"))),
});

/** A session holding `kif`, failing on any load diagnostic. */
export async function session(kif) {
  const kb = new Session();
  const report = await kb.ingest(Source.kif(kif, "t.kif"));
  if (report.errors.length) throw new Error(report.errors.join("\n"));
  return kb;
}
