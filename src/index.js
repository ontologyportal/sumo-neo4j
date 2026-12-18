/**
 * A SUMO knowledge base held by a `sigmakee/sdk` `Session` as a Neo4j
 * property graph, written as a Cypher script for an empty database
 * (`cypher-shell -f FILE`).  See {@link module:graph} for the graph model.
 *
 * @module
 */

import { readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { init, Session, Source } from "sigmakee/sdk";

import { build } from "./graph.js";
import { DEFAULT_BROWSE_URL, render } from "./render.js";

export { DEFAULT_BROWSE_URL };

/**
 * Export `kb` as a Neo4j property graph.
 *
 * @param {Session} kb a session with the KB's files ingested and promoted
 * @param {{ batchSize?: number, browseUrl?: string | null }} [opts] rows per
 *   `UNWIND` statement (default 1000), and the prefix of each term's `url`
 *   property (default Sigma's term browser; `null` for none)
 * @returns {{ text: string, stats: import("./graph.js").Neo4jStats }}
 */
export function toNeo4j(kb, opts = {}) {
  if (typeof kb.rootSentenceSources !== "function") {
    throw new Error(
      "this sigmakee has no Session.rootSentenceSources(); sumo-neo4j needs a newer sigmakee",
    );
  }
  const { graph, stats } = build(kb);
  return { text: render(graph, stats, opts), stats };
}

/** The `.kif` files `paths` name: files as given, directories' `*.kif`
 *  files in name order. */
async function kifFiles(paths) {
  const files = [];
  for (const p of paths) {
    if ((await stat(p)).isDirectory()) {
      const names = (await readdir(p)).filter((n) => n.endsWith(".kif")).sort();
      files.push(...names.map((n) => join(p, n)));
    } else {
      files.push(p);
    }
  }
  return files;
}

/**
 * A new session with the KIF files and directories in `paths` loaded.
 *
 * @param {string[]} paths
 * @returns {Promise<{ kb: Session, errors: string[] }>} the session and the
 *   parse and validation diagnostics of the load
 */
export async function loadKb(paths) {
  const wasm = fileURLToPath(import.meta.resolve("sigmakee/engine_bg.wasm"));
  await init({ module_or_path: await readFile(wasm) });
  const kb = new Session();
  const errors = [];
  const tags = [];
  for (const file of await kifFiles(paths)) {
    const report = await kb.ingest(Source.kif(await readFile(file, "utf8"), file), {
      promote: false,
    });
    errors.push(...report.errors);
    tags.push(...report.files);
  }
  errors.push(...kb.promoteAll(tags));
  return { kb, errors };
}

/** The one-line summary of `stats` the CLI logs. */
export function summary(s) {
  return (
    `Neo4j: ${s.sentences} sentences: ${s.factEdges} facts as relationships, ` +
    `${s.axioms} axiom nodes, ${s.annotations} annotations, ${s.skipped} skipped; ` +
    `${s.terms} term nodes, ${s.relationships} relationships of ` +
    `${s.relationshipTypes} types`
  );
}
