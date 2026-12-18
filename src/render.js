/**
 * A {@link import("./graph.js").Graph} as a Cypher script for an empty Neo4j
 * database: uniqueness constraints, then the term and axiom nodes, then the
 * relationships, in `UNWIND` batches.
 *
 * @module
 */

import { compareStrings } from "./graph.js";

/** Sigma's term-browser URL prefix, the default `browseUrl`. */
export const DEFAULT_BROWSE_URL =
  "https://sigma.ontologyportal.org:8443/sigma/Browse.jsp?" +
  "lang=EnglishLanguage&flang=SUO-KIF&kb=SUMO&term=";

/** A Cypher string literal. */
export function cypherString(s) {
  let out = '"';
  for (const c of s) {
    const code = c.codePointAt(0);
    if (c === '"') out += '\\"';
    else if (c === "\\") out += "\\\\";
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (c === "\t") out += "\\t";
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      out += `\\u${code.toString(16).padStart(4, "0")}`;
    } else out += c;
  }
  return `${out}"`;
}

/** A relationship type, quoted so any SUMO relation name is valid. */
export function relType(name) {
  return `\`${name.replaceAll("`", "``")}\``;
}

/** `UNWIND [rows] AS row <body>;`, `batch` rows per statement. */
function batches(out, rows, batch, body) {
  for (let i = 0; i < rows.length; i += batch) {
    out.push(`UNWIND [\n${rows.slice(i, i + batch).join(",\n")}\n] AS row ${body};\n`);
  }
}

/**
 * The Cypher script that creates `graph` in an empty database.
 *
 * @param {import("./graph.js").Graph} graph
 * @param {import("./graph.js").Neo4jStats} stats
 * @param {{ batchSize?: number, browseUrl?: string | null }} [opts] rows per
 *   `UNWIND` statement (`0` is treated as `1`), and the prefix of each term's
 *   `url` property (`null` for none)
 */
export function render(graph, stats, { batchSize = 1000, browseUrl = DEFAULT_BROWSE_URL } = {}) {
  const batch = Math.max(batchSize, 1);
  const out = [
    "// SUMO as a Neo4j property graph, written by sumo-neo4j with sigmakee-rs.\n" +
      `// ${stats.terms} terms, ${stats.axioms} axioms, ${stats.relationships} ` +
      `relationships of ${stats.relationshipTypes} types.\n` +
      "// Load into an empty database: cypher-shell -f FILE\n\n",
    "CREATE CONSTRAINT term_name IF NOT EXISTS FOR (t:Term) REQUIRE t.name IS UNIQUE;\n" +
      "CREATE CONSTRAINT axiom_id IF NOT EXISTS FOR (a:Axiom) REQUIRE a.id IS UNIQUE;\n",
  ];

  const byLabels = new Map();
  for (const [name, node] of graph.terms) {
    const props = [`name: ${cypherString(name)}`];
    if (node.label !== null) props.push(`label: ${cypherString(node.label)}`);
    if (node.documentation !== null) {
      props.push(`documentation: ${cypherString(node.documentation)}`);
    }
    if (browseUrl !== null) props.push(`url: ${cypherString(browseUrl + name)}`);
    const key = node.labels.map((l) => `:${l}`).join("");
    if (!byLabels.has(key)) byLabels.set(key, []);
    byLabels.get(key).push(`{${props.join(", ")}}`);
  }
  for (const key of [...byLabels.keys()].sort(compareStrings)) {
    batches(out, byLabels.get(key), batch, `CREATE (t:Term${key}) SET t = row`);
  }

  const facts = [];
  const rules = [];
  const mentions = [];
  graph.axioms.forEach((ax, i) => {
    const id = i + 1;
    const props = [`id: ${id}`, `kif: ${cypherString(ax.kif)}`];
    if (ax.file !== null) props.push(`file: ${cypherString(ax.file)}`);
    if (ax.line !== null) props.push(`line: ${ax.line}`);
    (ax.fact ? facts : rules).push(`{${props.join(", ")}}`);
    mentions.push(`[${id}, [${ax.terms.map(cypherString).join(", ")}]]`);
  });
  batches(out, facts, batch, "CREATE (a:Axiom:Fact) SET a = row");
  batches(out, rules, batch, "CREATE (a:Axiom:Rule) SET a = row");

  for (const [rel, pairs] of graph.edges) {
    batches(
      out,
      pairs.map(([a, b]) => `[${cypherString(a)}, ${cypherString(b)}]`),
      batch,
      "MATCH (a:Term {name: row[0]}) MATCH (b:Term {name: row[1]}) " +
        `CREATE (a)-[:${relType(rel)}]->(b)`,
    );
  }
  batches(
    out,
    mentions,
    batch,
    "MATCH (a:Axiom {id: row[0]}) UNWIND row[1] AS name " +
      "MATCH (t:Term {name: name}) CREATE (t)-[:inAxiom]->(a)",
  );
  return out.join("");
}
